// Re-encodes every image under `uploads/` to strip EXIF/XMP/IPTC metadata.
// Dry-run by default; pass --apply to overwrite the objects in place.
//
//   pnpm tigris:strip-metadata
//   pnpm tigris:strip-metadata -- --apply
import "dotenv/config";
import { get, list, put } from "@tigrisdata/storage";
import sharp from "sharp";
import { stripImageMetadata } from "../src/server/express/uploads/imageMetadata.ts";

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
};

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not defined`);
  return value;
}

const apply = process.argv.includes("--apply");
const bucket = requiredEnv("S3_BUCKET");
const config = {
  bucket,
  accessKeyId: requiredEnv("S3_ACCESS_KEY_ID"),
  secretAccessKey: requiredEnv("S3_SECRET_ACCESS_KEY"),
  endpoint: process.env.S3_ENDPOINT ?? "https://t3.storage.dev",
};

let paginationToken: string | undefined;
let scanned = 0;
let changed = 0;
let skipped = 0;
let failed = 0;
let savedBytes = 0;

try {
  do {
    const page = await list({ prefix: "uploads/", limit: 100, paginationToken, config });
    if (page.error || !page.data) {
      throw page.error ?? new Error("Tigris no devolvió la lista de objetos");
    }

    for (const item of page.data.items) {
      const extension = item.name.split(".").pop()?.toLowerCase() ?? "";
      const mimetype = MIME_BY_EXTENSION[extension];
      if (!mimetype) {
        skipped += 1;
        continue;
      }

      scanned += 1;

      try {
        const file = await get(item.name, "file", { config });
        if (file.error || !file.data) {
          throw file.error ?? new Error("Tigris no devolvió el archivo");
        }

        const original = Buffer.from(await file.data.arrayBuffer());
        const metadata = await sharp(original).metadata();
        const hasMetadata = Boolean(metadata.exif ?? metadata.xmp ?? metadata.iptc);

        if (!hasMetadata) {
          skipped += 1;
          continue;
        }

        const clean = await stripImageMetadata(original, mimetype);
        changed += 1;
        savedBytes += original.length - clean.length;

        console.log(
          `[strip] key=${item.name} exif=${metadata.exif?.length ?? 0} bytes=${original.length}->${clean.length}${apply ? "" : " (dry-run)"}`,
        );

        if (apply) {
          const uploaded = await put(item.name, clean, {
            access: "public",
            allowOverwrite: true,
            contentType: mimetype,
            cacheControl: "public, max-age=86400",
            config,
          });
          if (uploaded.error) throw uploaded.error;
        }
      } catch (error) {
        failed += 1;
        console.error(
          `[strip] failed key=${item.name} message=${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    paginationToken = page.data.hasMore ? page.data.paginationToken : undefined;
  } while (paginationToken);

  console.log(
    `[strip] scanned=${scanned} changed=${changed} skipped=${skipped} failed=${failed} savedBytes=${savedBytes} applied=${apply}`,
  );

  if (!apply && changed > 0) {
    console.log("[strip] Ejecuta con --apply para sobrescribir los objetos.");
  }
  if (failed > 0) process.exitCode = 1;
} catch (error) {
  console.error(`[strip] fatal: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
