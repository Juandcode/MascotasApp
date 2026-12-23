import { existsSync } from "node:fs";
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

// Carpeta persistente: los modelos se descargan una sola vez
const DIST_CACHE_DIR = path.resolve(process.cwd(), "dist/models-cache");
const ROOT_CACHE_DIR = path.resolve(process.cwd(), "models-cache");

const CACHE_DIR =
  process.env.MODELS_DIR ?? (existsSync(DIST_CACHE_DIR) ? DIST_CACHE_DIR : ROOT_CACHE_DIR);

env.useBrowserCache = false;
env.useFSCache = true;
env.cacheDir = CACHE_DIR;
env.localModelPath = CACHE_DIR;
env.allowLocalModels = true;
// env.allowRemoteModels = false;

const OBJECT_DETECTION_MODEL = "Xenova/yolos-tiny";
const CLIP_ID = "Xenova/clip-vit-base-patch32";
const DINOV2_MODEL_ID = "Xenova/dinov2-base"; // embeddings de 768

// Opciones comunes para ahorrar memoria en onnxruntime-node
const MODEL_OPTIONS = {
  dtype: "q8" as const,
  session_options: {
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
    enableCpuMemArena: false,
  },
};

export function logMem(paso: string) {
  const rss = Math.round(process.memoryUsage().rss / 1e6);
  process.stdout.write(`[mem] ${paso}: ${rss} MB\n`);
}

export async function withDetector<T>(
  fn: (detector: Awaited<ReturnType<typeof pipeline<"object-detection">>>) => Promise<T>,
): Promise<T> {
  logMem("antes detector");
  const detector = await pipeline("object-detection", OBJECT_DETECTION_MODEL, MODEL_OPTIONS);
  logMem("detector cargado");
  try {
    return await fn(detector);
  } finally {
    await detector.dispose();
    logMem("detector liberado");
  }
}

export async function withClip<T>(
  fn: (clip: {
    tokenizer: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
    clipTexto: CLIPTextModelWithProjection;
    clipVisionProcesador: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>;
    clipVision: CLIPVisionModelWithProjection;
  }) => Promise<T>,
): Promise<T> {
  logMem("antes clip");
  const tokenizer = await AutoTokenizer.from_pretrained(CLIP_ID);
  const clipTexto = await CLIPTextModelWithProjection.from_pretrained(CLIP_ID, MODEL_OPTIONS);
  const clipVisionProcesador = await AutoProcessor.from_pretrained(CLIP_ID);
  const clipVision = await CLIPVisionModelWithProjection.from_pretrained(CLIP_ID, MODEL_OPTIONS);
  logMem("clip cargado");
  try {
    return await fn({ tokenizer, clipTexto, clipVisionProcesador, clipVision });
  } finally {
    await Promise.all([clipTexto.dispose(), clipVision.dispose()]);
    logMem("clip liberado");
  }
}

export async function withDino<T>(
  fn: (dino: {
    dinoProcesador: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>>;
    dinoModelo: Awaited<ReturnType<typeof AutoModel.from_pretrained>>;
  }) => Promise<T>,
): Promise<T> {
  logMem("antes dino");
  const dinoProcesador = await AutoProcessor.from_pretrained(DINOV2_MODEL_ID);
  const dinoModelo = await AutoModel.from_pretrained(DINOV2_MODEL_ID, MODEL_OPTIONS);
  logMem("dino cargado");
  try {
    return await fn({ dinoProcesador, dinoModelo });
  } finally {
    await dinoModelo.dispose();
    logMem("dino liberado");
  }
}

async function createVisionModels() {
  logMem("inicio");

  // 1. Verifica/descarga yolos-tiny y libera RAM
  await withDetector(async () => {
    logMem("detector ok en caché");
  });

  // 2. Verifica/descarga CLIP y libera RAM
  await withClip(async () => {
    logMem("clip ok en caché");
  });

  // 3. Verifica/descarga DINOv2 y libera RAM
  await withDino(async () => {
    logMem("dino ok en caché");
  });

  logMem("todos verificados y liberados");

  return {
    withDetector,
    withClip,
    withDino,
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
