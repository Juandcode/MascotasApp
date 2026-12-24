import { spawn } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  env,
  AutoModel,
  AutoProcessor,
  AutoTokenizer,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  RawImage,
  Tensor,
  pipeline,
} from "@huggingface/transformers";

const CACHE_DIR = "/tmp/transformers-cache";
const WORKER_PATH = path.resolve(process.cwd(), "src/server/infrastructure/visionWorker.mjs");

env.useBrowserCache = false;
env.useFSCache = true;
env.cacheDir = CACHE_DIR;

if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
}

const CLIP_ID = "Xenova/clip-vit-base-patch32";
const DINOV2_MODEL_ID = "Xenova/dinov2-base";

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

function serializeValue(val: unknown): unknown {
  if (!val || typeof val !== "object") return val;

  if (val instanceof URL) {
    return val.toString();
  }

  if (val instanceof Tensor) {
    const ctor = val.data.constructor.name;
    const raw = Array.from(val.data as ArrayLike<number | bigint>, (x) =>
      typeof x === "bigint" ? x.toString() : x,
    );
    return {
      __type: "Tensor",
      dtype: val.type,
      dims: Array.from(val.dims),
      ctor,
      data: raw,
    };
  }

  if (val instanceof RawImage) {
    return {
      __type: "RawImage",
      width: val.width,
      height: val.height,
      channels: val.channels,
      data: Array.from(val.data),
    };
  }

  if (ArrayBuffer.isView(val)) {
    return {
      __type: "Uint8Array",
      data: Array.from(new Uint8Array(val.buffer, val.byteOffset, val.byteLength)),
    };
  }

  if (Array.isArray(val)) return val.map(serializeValue);

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = serializeValue(v);
  }
  return out;
}

const TYPED_ARRAY_CTORS: Record<string, { from: (arr: Iterable<unknown>) => Tensor["data"] }> = {
  Float32Array,
  Float64Array,
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  BigInt64Array: {
    from: (arr) => BigInt64Array.from(arr, (x) => BigInt(x as string | number | bigint)),
  },
  BigUint64Array: {
    from: (arr) => BigUint64Array.from(arr, (x) => BigInt(x as string | number | bigint)),
  },
};

function reviveValue(val: unknown): unknown {
  if (!val || typeof val !== "object") return val;

  const rec = val as Record<string, unknown>;
  if (rec.__type === "Tensor") {
    const ctor = TYPED_ARRAY_CTORS[String(rec.ctor)] ?? Float32Array;
    const typedData = ctor.from(rec.data as Iterable<unknown>);
    return new Tensor(rec.dtype as Tensor["type"], typedData, rec.dims as number[]);
  }

  if (Array.isArray(val)) return val.map(reviveValue);

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    out[k] = reviveValue(v);
  }
  return out;
}

type WorkerTask = "detector" | "clipTexto" | "clipVision" | "dino";

let queue: Promise<unknown> = Promise.resolve();

function runWorker<T>(task: WorkerTask, args: unknown): Promise<T> {
  const next = queue.then(
    () =>
      new Promise<T>((resolve, reject) => {
        const child = spawn(process.execPath, [WORKER_PATH], {
          stdio: ["pipe", "pipe", "pipe"],
        });

        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];

        child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
        child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

        child.on("error", reject);
        child.on("close", (code) => {
          if (code !== 0) {
            const errText = Buffer.concat(stderrChunks).toString("utf8").trim();
            process.stdout.write(`[worker:${task}] exit=${code} stderr=${errText}\n`);
            reject(new Error(`visionWorker (${task}) salió con código ${code}: ${errText}`));
            return;
          }
          try {
            const raw = Buffer.concat(stdoutChunks).toString("utf8");
            const parsed = reviveValue(JSON.parse(raw)) as T;
            mem(`${task} worker cerrado`);
            resolve(parsed);
          } catch (err) {
            reject(err);
          }
        });

        child.stdin.write(JSON.stringify({ task, args: serializeValue(args) }));
        child.stdin.end();
      }),
  );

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

  // 1. Detector de objetos en subproceso efímero
  const detector = ((...args: Parameters<DetectorPipeline>) =>
    runWorker("detector", args)) as unknown as DetectorPipeline;

  // 2. CLIP texto: agrupa llamadas consecutivas del mismo tick en 1 solo subproceso y cachea por input_ids
  const textEmbedsCache = new Map<string, ClipTextOutput>();
  let pendingTextBatch: {
    items: Array<{
      key: string | null;
      args: Parameters<ClipTextCall>;
      resolve: (val: ClipTextOutput) => void;
      reject: (err: unknown) => void;
    }>;
  } | null = null;

  function flushTextBatch() {
    const batch = pendingTextBatch;
    pendingTextBatch = null;
    if (!batch || batch.items.length === 0) return;

    runWorker<ClipTextOutput[]>(
      "clipTexto",
      batch.items.map((item) => item.args),
    )
      .then((results) => {
        batch.items.forEach((item, idx) => {
          const out = results[idx];
          if (item.key && out) {
            textEmbedsCache.set(item.key, out);
          }
          item.resolve(out);
        });
      })
      .catch((err) => {
        for (const item of batch.items) item.reject(err);
      });
  }

  const clipTexto = (async (...args: Parameters<ClipTextCall>) => {
    const input = args[0] as { input_ids?: { data?: ArrayLike<number | bigint> } } | undefined;
    const cacheKey = input?.input_ids?.data ? Array.from(input.input_ids.data).join(",") : null;

    if (cacheKey && textEmbedsCache.has(cacheKey)) {
      return textEmbedsCache.get(cacheKey)!;
    }

    return new Promise<ClipTextOutput>((resolve, reject) => {
      if (!pendingTextBatch) {
        pendingTextBatch = { items: [] };
        setImmediate(flushTextBatch);
      }
      pendingTextBatch.items.push({ key: cacheKey, args, resolve, reject });
    });
  }) as ClipTextCall;

  // 3. CLIP visión en subproceso efímero
  const clipVision = ((...args: Parameters<CLIPVisionModelWithProjection["_call"]>) =>
    runWorker("clipVision", args)) as CLIPVisionModelWithProjection["_call"];

  // 4. DINOv2 en subproceso efímero
  const dinoModelo = ((
    ...args: Parameters<Awaited<ReturnType<typeof AutoModel.from_pretrained>>["_call"]>
  ) => runWorker("dino", args)) as Awaited<ReturnType<typeof AutoModel.from_pretrained>>["_call"];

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
