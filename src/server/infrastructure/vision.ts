import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import {
  env,
  AutoModel,
  AutoProcessor,
  AutoTokenizer,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  pipeline,
} from "@huggingface/transformers";

const CACHE_DIR = "/tmp/transformers-cache";

env.useBrowserCache = false;
env.useFSCache = true;
env.cacheDir = CACHE_DIR;

if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
}

const OBJECT_DETECTION_MODEL = "Xenova/yolos-tiny";
const CLIP_ID = "Xenova/clip-vit-base-patch32";
const DINOV2_MODEL_ID = "Xenova/dinov2-base";

const BASE_SESSION_OPTIONS = {
  intraOpNumThreads: 1,
  interOpNumThreads: 1,
  enableCpuMemArena: false,
  enableMemPattern: false,
  executionMode: "sequential" as const,
  graphOptimizationLevel: "basic" as const,
};

// Mantiene detector y DINOv2 en q8 para no alterar los vectores de 768 dimensiones en pgvector
const MODEL_OPTIONS = {
  dtype: "q8" as const,
  session_options: BASE_SESSION_OPTIONS,
};

// CLIP solo clasifica/valida etiquetas; q4 recorta RAM sin afectar el ranking de DINOv2
const CLIP_OPTIONS = {
  dtype: "q4" as const,
  session_options: BASE_SESSION_OPTIONS,
};

const IDLE_UNLOAD_MS = 2_000;

const mem = (paso: string) => {
  const rss = Math.round(process.memoryUsage().rss / 1e6);
  const total = Math.round(os.totalmem() / 1e6);
  let avail = Math.round(os.freemem() / 1e6);

  try {
    const info = fsSync.readFileSync("/proc/meminfo", "utf8");
    const match = info.match(/^MemAvailable:\s+(\d+)\s+kB$/m);
    if (match) {
      avail = Math.round(Number(match[1]) / 1000);
    }
  } catch {
    // Usa os.freemem() si /proc/meminfo no está disponible
  }

  process.stdout.write(`[mem] ${paso}: rss=${rss} MB | avail=${avail} MB / total=${total} MB\n`);
};

async function clearCache() {
  await fs.rm(CACHE_DIR, { recursive: true, force: true }).catch(() => {});
}

// Garantiza que solo exista 1 modelo ONNX abierto a la vez y lo reutiliza en bucles seguidos
type ModelKey = "detector" | "clipTexto" | "clipVision" | "dino";
type DisposableModel = { dispose: () => Promise<unknown> };

let activeKey: ModelKey | null = null;
let activeInstance: DisposableModel | null = null;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let queue: Promise<unknown> = Promise.resolve();

async function unloadActive() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = undefined;
  }
  if (activeInstance) {
    const key = activeKey;
    const instance = activeInstance;
    activeKey = null;
    activeInstance = null;
    await instance.dispose();
    await clearCache();

    const runtime = globalThis as typeof globalThis & {
      Bun?: { gc?: (force?: boolean) => void };
      gc?: () => void;
    };
    runtime.Bun?.gc?.(true);
    runtime.gc?.();

    mem(`${key} liberado`);
  }
}

function withSingleModel<M extends DisposableModel, R>(
  key: ModelKey,
  loader: () => Promise<M>,
  fn: (model: M) => Promise<R>,
): Promise<R> {
  const next = queue.then(async () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }

    if (activeKey !== key || !activeInstance) {
      await unloadActive();
      const loaded = await loader();
      await clearCache(); // Libera el archivo .onnx de tmpfs antes de inferir
      activeKey = key;
      activeInstance = loaded;
      mem(`${key} cargado`);
    }

    try {
      return await fn(activeInstance as M);
    } finally {
      idleTimer = setTimeout(() => {
        const cleanup = queue.then(unloadActive, unloadActive);
        queue = cleanup.catch(() => {});
      }, IDLE_UNLOAD_MS);
    }
  });

  queue = next.catch(() => {});
  return next;
}

type DetectorPipeline = Awaited<ReturnType<typeof pipeline<"object-detection">>>;
type ClipTextCall = CLIPTextModelWithProjection["_call"];
type ClipTextOutput = Awaited<ReturnType<ClipTextCall>>;

async function createVisionModels() {
  mem("inicio");

  // Tokenizador y procesadores ligeros; limpia /tmp al terminar
  const tokenizer = await AutoTokenizer.from_pretrained(CLIP_ID);
  const clipVisionProcesador = await AutoProcessor.from_pretrained(CLIP_ID);
  const dinoProcesador = await AutoProcessor.from_pretrained(DINOV2_MODEL_ID);
  await clearCache();
  mem("procesadores listos");

  // 1. Detector de objetos (baja resolución interna de 800/1333 a 320/512 para evitar pico OOM)
  const detector = ((...args: Parameters<DetectorPipeline>) =>
    withSingleModel(
      "detector",
      async () => {
        const pipe = await pipeline("object-detection", OBJECT_DETECTION_MODEL, MODEL_OPTIONS);
        const imageProcessor = (
          pipe.processor as unknown as {
            image_processor?: { size?: { shortest_edge?: number; longest_edge?: number } };
          }
        )?.image_processor;
        if (imageProcessor) {
          imageProcessor.size = { shortest_edge: 320, longest_edge: 512 };
        }
        return pipe;
      },
      (model) => model(...args),
    )) as DetectorPipeline;

  // 2. CLIP texto (reutiliza la sesión en el bucle de etiquetas y cachea cada resultado)
  const textEmbedsCache = new Map<string, ClipTextOutput>();

  const clipTexto = (async (...args: Parameters<ClipTextCall>) => {
    const input = args[0] as { input_ids?: { data?: ArrayLike<number | bigint> } } | undefined;
    const cacheKey = input?.input_ids?.data ? Array.from(input.input_ids.data).join(",") : null;

    if (cacheKey && textEmbedsCache.has(cacheKey)) {
      return textEmbedsCache.get(cacheKey)!;
    }

    return withSingleModel(
      "clipTexto",
      () => CLIPTextModelWithProjection.from_pretrained(CLIP_ID, CLIP_OPTIONS),
      async (model) => {
        if (cacheKey && textEmbedsCache.has(cacheKey)) {
          return textEmbedsCache.get(cacheKey)!;
        }
        const result = await model(...args);
        if (cacheKey) {
          textEmbedsCache.set(cacheKey, result);
        }
        return result;
      },
    );
  }) as ClipTextCall;

  // 3. CLIP visión
  const clipVision = (...args: Parameters<CLIPVisionModelWithProjection["_call"]>) =>
    withSingleModel(
      "clipVision",
      () => CLIPVisionModelWithProjection.from_pretrained(CLIP_ID, CLIP_OPTIONS),
      (model) => model(...args),
    );

  // 4. DINOv2
  const dinoModelo = (
    ...args: Parameters<Awaited<ReturnType<typeof AutoModel.from_pretrained>>["_call"]>
  ) =>
    withSingleModel(
      "dino",
      () => AutoModel.from_pretrained(DINOV2_MODEL_ID, MODEL_OPTIONS),
      (model) => model(...args),
    );

  return {
    detector,
    tokenizer,
    clipTexto,
    clipVisionProcesador,
    clipVision,
    dinoProcesador,
    dinoModelo,
  };
}

export type VisionModels = Awaited<ReturnType<typeof createVisionModels>>;

let visionModelsPromise: Promise<VisionModels> | undefined;

export function loadVisionModels(): Promise<VisionModels> {
  visionModelsPromise ??= createVisionModels().catch((error: unknown) => {
    visionModelsPromise = undefined;
    throw error;
  });

  return visionModelsPromise;
}
