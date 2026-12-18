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

// Limita los hilos de ONNX Runtime para no duplicar memoria en Bun
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
}

const OBJECT_DETECTION_MODEL = "Xenova/yolos-tiny";
// Usamos base-patch32 (~150 MB en q8) en lugar de large-patch14 (~1.7 GB) para que quepa junto a DINOv2 en RAM
const CLIP_ID = "Xenova/clip-vit-base-patch32";
const DINOV2_MODEL_ID = "Xenova/dinov2-base";

async function clearCache() {
  await fs.rm(CACHE_DIR, { recursive: true, force: true }).catch(() => { });
}

async function createVisionModels() {
  // 1. Detector de objetos (~10 MB en q8)
  const detector = await pipeline("object-detection", OBJECT_DETECTION_MODEL, {
    dtype: "q8",
  });
  await clearCache();

  // 2. CLIP texto y visión (~150 MB en q8)
  const tokenizer = await AutoTokenizer.from_pretrained(CLIP_ID);
  const clipTexto = await CLIPTextModelWithProjection.from_pretrained(CLIP_ID, {
    dtype: "q8",
  });
  await clearCache();

  const clipVisionProcesador = await AutoProcessor.from_pretrained(CLIP_ID);
  const clipVision = await CLIPVisionModelWithProjection.from_pretrained(
    CLIP_ID,
    { dtype: "q8" }
  );
  await clearCache();

  // 3. DINOv2 (~90 MB en q8)
  const dinoProcesador = await AutoProcessor.from_pretrained(DINOV2_MODEL_ID);
  const dinoModelo = await AutoModel.from_pretrained(DINOV2_MODEL_ID, {
    dtype: "q8",
  });
  await clearCache();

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