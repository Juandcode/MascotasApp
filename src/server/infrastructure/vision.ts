import fs from "node:fs/promises";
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

const MODEL_OPTIONS = {
  dtype: "q8" as const,
  session_options: {
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
    enableCpuMemArena: false,
  },
};

const mem = (paso: string) => {
  const rss = Math.round(process.memoryUsage().rss / 1e6);
  process.stdout.write(`[mem] ${paso}: ${rss} MB\n`);
};

async function clearCache() {
  await fs.rm(CACHE_DIR, { recursive: true, force: true }).catch(() => {});
}

// Evita que dos llamadas abran dos sesiones ONNX al mismo tiempo
let queue: Promise<unknown> = Promise.resolve();
function runExclusive<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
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

  // 1. Detector de objetos: descarga en /tmp, ejecuta, libera sesión ONNX y borra /tmp
  const detector = ((...args: Parameters<DetectorPipeline>) =>
    runExclusive(async () => {
      const model = await pipeline("object-detection", OBJECT_DETECTION_MODEL, MODEL_OPTIONS);
      mem("detector cargado");
      try {
        return await model(...args);
      } finally {
        await model.dispose();
        await clearCache();
        mem("detector liberado");
      }
    })) as DetectorPipeline;

  // 2. CLIP texto: cachea el vector de cada etiqueta por input_ids para no recargar en bucles
  const textEmbedsCache = new Map<string, ClipTextOutput>();

  const clipTexto = (async (...args: Parameters<ClipTextCall>) => {
    const input = args[0] as { input_ids?: { data?: ArrayLike<number | bigint> } } | undefined;
    const cacheKey = input?.input_ids?.data ? Array.from(input.input_ids.data).join(",") : null;

    if (cacheKey && textEmbedsCache.has(cacheKey)) {
      return textEmbedsCache.get(cacheKey)!;
    }

    return runExclusive(async () => {
      if (cacheKey && textEmbedsCache.has(cacheKey)) {
        return textEmbedsCache.get(cacheKey)!;
      }

      const model = await CLIPTextModelWithProjection.from_pretrained(CLIP_ID, MODEL_OPTIONS);
      mem("clip texto cargado");
      try {
        const result = await model(...args);
        if (cacheKey) {
          textEmbedsCache.set(cacheKey, result);
        }
        return result;
      } finally {
        await model.dispose();
        await clearCache();
        mem("clip texto liberado");
      }
    });
  }) as ClipTextCall;

  // 3. CLIP visión
  const clipVision = (...args: Parameters<CLIPVisionModelWithProjection["_call"]>) =>
    runExclusive(async () => {
      const model = await CLIPVisionModelWithProjection.from_pretrained(CLIP_ID, MODEL_OPTIONS);
      mem("clip vision cargado");
      try {
        return await model(...args);
      } finally {
        await model.dispose();
        await clearCache();
        mem("clip vision liberado");
      }
    });

  // 4. DINOv2
  const dinoModelo = (
    ...args: Parameters<Awaited<ReturnType<typeof AutoModel.from_pretrained>>["_call"]>
  ) =>
    runExclusive(async () => {
      const model = await AutoModel.from_pretrained(DINOV2_MODEL_ID, MODEL_OPTIONS);
      mem("dino cargado");
      try {
        return await model(...args);
      } finally {
        await model.dispose();
        await clearCache();
        mem("dino liberado");
      }
    });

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
