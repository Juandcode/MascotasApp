// Makes the Tigris bucket publicly readable (option A) using the same S3_*
// environment variables as src/server/infrastructure/tigris.ts.
//
// Usage:
//   node scripts/make-bucket-public.mjs
//
// Requires S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY in .env.
import "dotenv/config";
import { updateBucket } from "@tigrisdata/storage";

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not defined`);
  }
  return value;
}

const bucket = requiredEnv("S3_BUCKET");
const config = {
  accessKeyId: requiredEnv("S3_ACCESS_KEY_ID"),
  secretAccessKey: requiredEnv("S3_SECRET_ACCESS_KEY"),
  endpoint: process.env.S3_ENDPOINT ?? "https://t3.storage.dev",
};

const result = await updateBucket(bucket, { access: "public", config });

if (result.error) {
  console.error(`[tigris] no se pudo hacer público el bucket "${bucket}": ${result.error.message}`);
  process.exitCode = 1;
} else {
  console.log(`[tigris] bucket="${bucket}" access=public updated=${result.data.updated}`);
  console.log("Los objetos existentes y futuros serán legibles con su URL pública.");
}
