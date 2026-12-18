import {
  env,
  AutoModel,
  AutoProcessor,
  AutoTokenizer,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  pipeline,
} from "@huggingface/transformers";

// Desactiva la caché en disco para no llenar /tmp (soluciona ENOSPC y EACCES)
env.useBrowserCache = false;
env.useFSCache = true;
env.cacheDir = "/tmp/transformers-cache";


const OBJECT_DETECTION_MODEL = "Xenova/yolos-tiny";
// Cambiamos large-patch14 (~1.7 GB) por base-patch32 (~150 MB en q8) para no agotar la RAM
const CLIP_ID = "Xenova/clip-vit-base-patch32";
const DINOV2_MODEL_ID = "Xenova/dinov2-base";

async function createVisionModels() {
  const [
    detector,
    tokenizer,
    clipTexto,
    clipVisionProcesador,
    clipVision,
    dinoProcesador,
    dinoModelo,
  ] = await Promise.all([
    pipeline("object-detection", OBJECT_DETECTION_MODEL, { dtype: "q8" }),
    AutoTokenizer.from_pretrained(CLIP_ID),
    CLIPTextModelWithProjection.from_pretrained(CLIP_ID, { dtype: "q8" }),
    AutoProcessor.from_pretrained(CLIP_ID),
    CLIPVisionModelWithProjection.from_pretrained(CLIP_ID, { dtype: "q8" }),
    AutoProcessor.from_pretrained(DINOV2_MODEL_ID),
    AutoModel.from_pretrained(DINOV2_MODEL_ID, { dtype: "q8" }),
  ]);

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