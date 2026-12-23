import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { list, get } from "@tigrisdata/storage";

const MODELS_DIR = path.resolve(process.cwd(), "models-cache");
const KEY_PREFIX = "models-cache/";

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not defined`);
  }
  return value;
}

const config = {
  bucket: requiredEnv("S3_BUCKET"),
  accessKeyId: requiredEnv("S3_ACCESS_KEY_ID"),
  secretAccessKey: requiredEnv("S3_SECRET_ACCESS_KEY"),
  endpoint: process.env.S3_ENDPOINT || "https://t3.storage.dev",
};

let paginationToken;
let downloaded = 0;

do {
  const listed = await list({
    prefix: KEY_PREFIX,
    ...(paginationToken ? { paginationToken } : {}),
    config,
  });

  if (listed.error) {
    throw new Error(`No se pudo listar Tigris: ${listed.error.message}`);
  }

  for (const item of listed.data?.items ?? []) {
    if (!item.name || item.name.endsWith("/")) continue;

    const relPath = item.name.slice(KEY_PREFIX.length);
    const target = path.join(MODELS_DIR, relPath);
    if (fs.existsSync(target)) continue;

    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tempFile = `${target}.part`;

    const fileResult = await get(item.name, "stream", { config });
    if (fileResult.error || !fileResult.data) {
      throw new Error(
        `No se pudo descargar ${item.name}: ${fileResult.error?.message ?? "respuesta vacía"}`,
      );
    }

    await pipeline(Readable.fromWeb(fileResult.data), fs.createWriteStream(tempFile));
    fs.renameSync(tempFile, target);
    downloaded += 1;
    console.log(`Descargado: ${relPath}`);
  }

  paginationToken = listed.data?.hasMore ? listed.data.paginationToken : undefined;
} while (paginationToken);

if (downloaded === 0 && !fs.existsSync(MODELS_DIR)) {
  throw new Error(`No se encontraron archivos bajo ${config.bucket}/${KEY_PREFIX}`);
}
