import { accessSync, constants, existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  env,
  AutoModel,
  AutoProcessor,
  AutoTokenizer,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  pipeline,
} from "@huggingface/transformers";

const DIST_CACHE_DIR = path.resolve(process.cwd(), "dist/models-cache");
const ROOT_CACHE_DIR = path.resolve(process.cwd(), "models-cache");

// Carpeta de solo lectura donde ya vienen modelos del build (si existe)
const BUNDLED_MODELS_DIR = existsSync(DIST_CACHE_DIR) ? DIST_CACHE_DIR : ROOT_CACHE_DIR;

// Carpeta con permiso de escritura para guardar descargas nuevas sin EACCES
function resolveWritableCacheDir(): string {
  if (process.env.MODELS_DIR) {
    mkdirSync(process.env.MODELS_DIR, { recursive: true });
    return process.env.MODELS_DIR;
  }

  for (const dir of [BUNDLED_MODELS_DIR, path.join(os.tmpdir(), "models-cache")]) {
    try {
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      accessSync(dir, constants.W_OK);
      return dir;
    } catch {
      // Sin permiso de escritura en este directorio; usa el siguiente
    }
  }

  return path.join(os.tmpdir(), "models-cache");
}

const CACHE_DIR = resolveWritableCacheDir();

env.useBrowserCache = false;
env.useFSCache = true;
env.cacheDir = CACHE_DIR;
env.localModelPath = BUNDLED_MODELS_DIR;
env.allowLocalModels = true;
env.allowRemoteModels = true;

const OBJECT_DETECTION_MODEL = "Xenova/yolos-tiny";
const CLIP_ID = "Xenova/clip-vit-base-patch32";
const DINOV2_MODEL_ID = "Xenova/dinov2-base"; // embeddings de 768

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

// Evita que dos llamadas abran dos sesiones ONNX al mismo tiempo
let queue: Promise<unknown> = Promise.resolve();
function runExclusive<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => {});
  return next;
}

type DetectorPipeline = Awaited<ReturnType<typeof pipeline<"object-detection">>>;

async function createVisionModels() {
  mem("inicio");

  // Procesadores y tokenizador ligeros
  const tokenizer = await AutoTokenizer.from_pretrained(CLIP_ID);
  const clipVisionProcesador = await AutoProcessor.from_pretrained(CLIP_ID);
  const dinoProcesador = await AutoProcessor.from_pretrained(DINOV2_MODEL_ID);
  mem("procesadores listos");

  // 1. Detector de objetos (conserva todas las sobrecargas con as DetectorPipeline)
  const detector = ((...args: Parameters<DetectorPipeline>) =>
    runExclusive(async () => {
      const model = await pipeline("object-detection", OBJECT_DETECTION_MODEL, MODEL_OPTIONS);
      mem("detector cargado");
      try {
        return await model(...args);
      } finally {
        await model.dispose();
        mem("detector liberado");
      }
    })) as DetectorPipeline;

  // 2. CLIP texto
  const clipTexto = (...args: Parameters<CLIPTextModelWithProjection["_call"]>) =>
    runExclusive(async () => {
      const model = await CLIPTextModelWithProjection.from_pretrained(CLIP_ID, MODEL_OPTIONS);
      mem("clip texto cargado");
      try {
        return await model(...args);
      } finally {
        await model.dispose();
        mem("clip texto liberado");
      }
    });

  // 3. CLIP visión
  const clipVision = (...args: Parameters<CLIPVisionModelWithProjection["_call"]>) =>
    runExclusive(async () => {
      const model = await CLIPVisionModelWithProjection.from_pretrained(CLIP_ID, MODEL_OPTIONS);
      mem("clip vision cargado");
      try {
        return await model(...args);
      } finally {
        await model.dispose();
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
