import { existsSync } from 'node:fs';
import {
  env,
  AutoModel,
  AutoProcessor,
  AutoTokenizer,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  pipeline,
} from "@huggingface/transformers";
import path from "path";

// Carpeta persistente: los modelos se descargan una sola vez
const DIST_CACHE_DIR = path.resolve(process.cwd(), "dist/models-cache");
const ROOT_CACHE_DIR = path.resolve(process.cwd(), "models-cache");
console.log(ROOT_CACHE_DIR);
const CACHE_DIR =
  process.env.MODELS_DIR ??
  (existsSync(DIST_CACHE_DIR) ? DIST_CACHE_DIR : ROOT_CACHE_DIR);

env.useBrowserCache = false;
env.useFSCache = true;
env.cacheDir = CACHE_DIR;
env.localModelPath = CACHE_DIR;
env.allowLocalModels = true;
env.allowRemoteModels = false;

const OBJECT_DETECTION_MODEL = "Xenova/yolos-tiny";
const CLIP_ID = "Xenova/clip-vit-large-patch14";
const DINOV2_MODEL_ID = "Xenova/dinov2-base"; // embeddings de 768

// Opciones comunes para ahorrar memoria en onnxruntime-node
const MODEL_OPTIONS = {
  dtype: "fp16" as const,
  session_options: {
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
    enableCpuMemArena: false,
  },
};

const mem = (paso: string) =>
  console.log(paso, Math.round(process.memoryUsage().rss / 1e6), "MB");

async function createVisionModels() {
  mem("inicio");

  // 1. Detector de objetos
  const detector = await pipeline(
    "object-detection",
    OBJECT_DETECTION_MODEL,
    MODEL_OPTIONS,
  );
  mem("detector");

  // 2. CLIP texto y visión
  const tokenizer = await AutoTokenizer.from_pretrained(CLIP_ID);
  const clipTexto = await CLIPTextModelWithProjection.from_pretrained(
    CLIP_ID,
    MODEL_OPTIONS,
  );
  mem("clip texto");

  const clipVisionProcesador = await AutoProcessor.from_pretrained(CLIP_ID);
  const clipVision = await CLIPVisionModelWithProjection.from_pretrained(
    CLIP_ID,
    MODEL_OPTIONS,
  );
  mem("clip vision");

  // 3. DINOv2
  const dinoProcesador = await AutoProcessor.from_pretrained(DINOV2_MODEL_ID);
  const dinoModelo = await AutoModel.from_pretrained(
    DINOV2_MODEL_ID,
    MODEL_OPTIONS,
  );
  mem("dino");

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
