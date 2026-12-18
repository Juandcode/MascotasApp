import {
  env,
  AutoModel,
  AutoProcessor,
  AutoTokenizer,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  pipeline,
} from "@huggingface/transformers";

env.cacheDir = "/tmp/transformers-cache";
const OBJECT_DETECTION_MODEL = "Xenova/yolos-tiny";
//const ZERO_SHOT_MODEL = "Xenova/clip-vit-base-patch32";
//const CLIP_ID = "Xenova/clip-vit-base-patch32";
const CLIP_ID = "Xenova/clip-vit-large-patch14";
const DINOV2_MODEL_ID = "Xenova/dinov2-base";

async function createVisionModels() {
  const detector = await pipeline("object-detection", OBJECT_DETECTION_MODEL);
  //const classifier = await pipeline("zero-shot-image-classification", ZERO_SHOT_MODEL);

  const tokenizer = await AutoTokenizer.from_pretrained(CLIP_ID);
  const clipTexto = await CLIPTextModelWithProjection.from_pretrained(CLIP_ID);
  const clipVisionProcesador = await AutoProcessor.from_pretrained(CLIP_ID);
  const clipVision = await CLIPVisionModelWithProjection.from_pretrained(CLIP_ID);

  const dinoProcesador = await AutoProcessor.from_pretrained(DINOV2_MODEL_ID);
  const dinoModelo = await AutoModel.from_pretrained(DINOV2_MODEL_ID);

  return {
    detector,
    //classifier,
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
