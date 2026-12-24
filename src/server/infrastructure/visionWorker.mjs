import fs from "node:fs/promises";
import {
  env,
  AutoModel,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  RawImage,
  Tensor,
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
  dtype: "q8",
  session_options: {
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
    enableCpuMemArena: false,
    enableMemPattern: false,
    executionMode: "sequential",
    graphOptimizationLevel: "basic",
  },
};

function revive(val) {
  if (!val || typeof val !== "object") return val;
  if (val.__type === "Tensor") {
    const Typed = globalThis[val.ctor] ?? Float32Array;
    const data =
      val.ctor === "BigInt64Array" || val.ctor === "BigUint64Array"
        ? Typed.from(val.data, (x) => BigInt(x))
        : Typed.from(val.data);
    return new Tensor(val.dtype, data, val.dims);
  }
  if (val.__type === "RawImage") {
    return new RawImage(Uint8ClampedArray.from(val.data), val.width, val.height, val.channels);
  }
  if (val.__type === "Uint8Array") {
    return Uint8Array.from(val.data);
  }
  if (Array.isArray(val)) return val.map(revive);
  const out = {};
  for (const [k, v] of Object.entries(val)) out[k] = revive(v);
  return out;
}

function serialize(val) {
  if (!val || typeof val !== "object") return val;
  if (typeof val.dims !== "undefined" && typeof val.data !== "undefined" && val.type) {
    return {
      __type: "Tensor",
      dtype: val.type,
      dims: Array.from(val.dims),
      ctor: val.data.constructor.name,
      data: Array.from(val.data, (x) => (typeof x === "bigint" ? x.toString() : x)),
    };
  }
  if (Array.isArray(val)) return val.map(serialize);
  const out = {};
  for (const [k, v] of Object.entries(val)) out[k] = serialize(v);
  return out;
}

try {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const { task, args } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const revivedArgs = revive(args);

  let result;
  if (task === "detector") {
    const pipe = await pipeline("object-detection", OBJECT_DETECTION_MODEL, MODEL_OPTIONS);
    if (pipe.processor?.image_processor) {
      pipe.processor.image_processor.size = { shortest_edge: 320, longest_edge: 512 };
    }
    await fs.rm(CACHE_DIR, { recursive: true, force: true }).catch(() => {});
    result = await pipe(...revivedArgs);
  } else if (task === "clipTexto") {
    const model = await CLIPTextModelWithProjection.from_pretrained(CLIP_ID, MODEL_OPTIONS);
    await fs.rm(CACHE_DIR, { recursive: true, force: true }).catch(() => {});
    result = [];
    for (const callArgs of revivedArgs) {
      const out = await model(...callArgs);
      result.push({ text_embeds: out.text_embeds });
    }
  } else if (task === "clipVision") {
    const model = await CLIPVisionModelWithProjection.from_pretrained(CLIP_ID, MODEL_OPTIONS);
    await fs.rm(CACHE_DIR, { recursive: true, force: true }).catch(() => {});
    result = await model(...revivedArgs);
  } else if (task === "dino") {
    const model = await AutoModel.from_pretrained(DINOV2_MODEL_ID, MODEL_OPTIONS);
    await fs.rm(CACHE_DIR, { recursive: true, force: true }).catch(() => {});
    result = await model(...revivedArgs);
  } else {
    throw new Error(`Tarea desconocida en visionWorker: ${task}`);
  }

  process.stdout.write(JSON.stringify(serialize(result)));
  process.exit(0);
} catch (err) {
  process.stderr.write(`${err?.stack ?? String(err)}\n`);
  process.exit(1);
}
