import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
    S3Client,
    ListObjectsV2Command,
    GetObjectCommand,
} from "@aws-sdk/client-s3";

const MODELS_DIR = path.resolve(process.cwd(), "models-cache");
const KEY_PREFIX = "models-cache/";

const bucket = process.env.S3_BUCKET;
const accessKeyId = process.env.S3_ACCESS_KEY_ID;
const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;

if (!bucket || !accessKeyId || !secretAccessKey) {
    throw new Error(
        "Faltan S3_BUCKET, S3_ACCESS_KEY_ID o S3_SECRET_ACCESS_KEY en el entorno.",
    );
}

const s3 = new S3Client({
    region: "auto",
    endpoint: process.env.S3_ENDPOINT || "https://storage.dev",
    credentials: { accessKeyId, secretAccessKey },
});

let continuationToken;
let downloaded = 0;

do {
    const listed = await s3.send(
        new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: KEY_PREFIX,
            ContinuationToken: continuationToken,
        }),
    );

    for (const obj of listed.Contents ?? []) {
        if (!obj.Key || obj.Key.endsWith("/")) continue;

        const relPath = obj.Key.slice(KEY_PREFIX.length);
        const target = path.join(MODELS_DIR, relPath);
        if (fs.existsSync(target)) continue;

        fs.mkdirSync(path.dirname(target), { recursive: true });
        const tempFile = `${target}.part`;

        const res = await s3.send(
            new GetObjectCommand({ Bucket: bucket, Key: obj.Key }),
        );
        if (!res.Body) {
            throw new Error(`Respuesta vacía en Tigris para ${obj.Key}`);
        }

        await pipeline(
            Readable.fromWeb(res.Body.transformToWebStream()),
            fs.createWriteStream(tempFile),
        );
        fs.renameSync(tempFile, target);
        downloaded += 1;
        console.log(`Descargado: ${relPath}`);
    }

    continuationToken = listed.IsTruncated
        ? listed.NextContinuationToken
        : undefined;
} while (continuationToken);

if (downloaded === 0 && !fs.existsSync(MODELS_DIR)) {
    throw new Error(`No se encontraron archivos bajo s3://${bucket}/${KEY_PREFIX}`);
}