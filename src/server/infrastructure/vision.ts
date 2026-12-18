import fs from "node:fs/promises";
import {
  env,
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

// Reduce el consumo de RAM de hilos paralelos en ONNX Runtime
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
}

const OBJECT_DETECTION_MODEL = "Xenova/yolos-tiny";
const CLIP_ID = "Xenova/clip-vit-base-patch32";

async function clearCache() {
  await fs.rm(CACHE_DIR, { recursive: true, force: true }).catch(() => { });
}

async function createVisionModels() {
  // 1. Carga detector y limpia /tmp inmediatamente para liberar RAM (tmpfs)
  const detector = await pipeline("object-detection", OBJECT_DETECTION_MODEL, {
    dtype: "q8",
  });
  await clearCache();

  // 2. Carga CLIP (texto y visión) y limpia /tmp inmediatamente
  const tokenizer = await AutoTokenizer.from_pretrained(CLIP_ID);
  const clipTexto = await CLIPTextModelWithProjection.from_pretrained(CLIP_ID, {
    dtype: "q8",
  });
  const clipVisionProcesador = await AutoProcessor.from_pretrained(CLIP_ID);
  const clipVision = await CLIPVisionModelWithProjection.from_pretrained(
    CLIP_ID,
    { dtype: "q8" }
  );
  await clearCache();

  return {
    detector,
    tokenizer,
    clipTexto,
    clipVisionProcesador,
    clipVision,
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