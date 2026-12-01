import { randomUUID } from "node:crypto";
import { deleteImage, uploadImage, type UploadedImage } from "../../infrastructure/tigris.ts";
import { analizarFoto } from "../services/analisys.ts";
import { createPhotoLostPet } from "../services/photoPetLost.ts";
import { AppError, attempt, ErrorResult, Errors, toErrorResult } from "../../../helpers/errors.ts";
import { logger } from "../../../helpers/logger.ts";

export const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024;
export const MAX_REQUEST_SIZE_BYTES = MAX_FILE_SIZE_BYTES + 1024 * 1024;
export const UPLOAD_FIELD = "file";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/webp": ".webp",
};

export type ImageUploadInput = {
  buffer: Buffer;
  mimetype: string;
  idUser: string;
  idPet: string;
};

type ImageUploadResult =
  | {
      ok: true;
      status: 201;
      body: { filename: string; key: string; url: string; size: number; mimetype: string };
    }
  | ErrorResult;

export type UploadedImageMetadata = {
  filename: string;
  key: string;
  url: string;
  size: number;
  mimetype: string;
};

function sniffImageMimeType(buffer: Buffer): string | undefined {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  if (buffer.length >= PNG_SIGNATURE.length && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return "image/png";
  }

  const header = buffer.subarray(0, 6).toString("ascii");
  if (header === "GIF87a" || header === "GIF89a") {
    return "image/gif";
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  return undefined;
}

function validateImageInput(
  input: ImageUploadInput,
): { ok: true; mimetype: string; extension: string } | { ok: false; error: string } {
  if (input.buffer.length === 0) {
    return { ok: false, error: "El archivo está vacío" };
  }

  if (input.buffer.length > MAX_FILE_SIZE_BYTES) {
    return { ok: false, error: "El archivo supera el máximo de 15 MB" };
  }

  const declaredMimeType = input.mimetype.toLowerCase().replace("image/jpg", "image/jpeg");
  const extension = IMAGE_EXTENSIONS[declaredMimeType];
  if (!extension) {
    return { ok: false, error: "Solo se permiten imágenes JPEG, PNG, GIF o WebP" };
  }

  if (sniffImageMimeType(input.buffer) !== declaredMimeType) {
    return { ok: false, error: "El contenido del archivo no corresponde a una imagen válida" };
  }

  return { ok: true, mimetype: declaredMimeType, extension };
}

function formatUploadDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

async function removeUploadedImage(key: string): Promise<void> {
  try {
    await deleteImage(key);
    logger.log(`[upload] rollback key=${key}`);
  } catch (error) {
    logger.error(`[upload] rollback failure key=${key}`, error);
  }
}

export async function processImageUpload(input: ImageUploadInput): Promise<ImageUploadResult> {
  const validation = validateImageInput(input);
  if (!validation.ok) {
    logger.log(`[upload] rejected reason=${validation.error}`);
    return { ok: false, status: 400, error: validation.error };
  }

  const filename = `${formatUploadDate(new Date())}_${randomUUID()}${validation.extension}`;
  const key = `uploads/${input.idUser}/${input.idPet}/${filename}`;
  const startedAt = Date.now();

  let uploaded: UploadedImage | undefined;

  try {
    // 1. Análisis
    const analysis = await attempt(
      () =>
        analizarFoto(new Blob([new Uint8Array(input.buffer)], { type: validation.mimetype }), {
          conEmbedding: true,
        }),
      (cause) => Errors.upstream("No se pudo analizar la imagen", cause),
    );

    if (!analysis.esAnimal) {
      throw Errors.unprocessable("La imagen no contiene un animal");
    }

    // 2. Storage
    uploaded = await attempt(
      () => uploadImage(key, input.buffer, validation.mimetype),
      (cause) => Errors.internal("No se pudo guardar el archivo", cause),
    );

    // 3. Base de datos
    const persisted = await attempt(
      () =>
        createPhotoLostPet({
          key: uploaded!.key,
          url: uploaded!.url,
          petId: input.idPet,
          idUser: input.idUser,
          embedding: analysis.embedding,
        }),
      (cause) => Errors.internal("No se pudo guardar el archivo", cause),
    );

    if (!persisted.ok) {
      throw new AppError(persisted.status, persisted.error);
    }

    logger.log(
      `[upload] success key=${uploaded.key} photoId=${persisted.photo.id} durationMs=${Date.now() - startedAt}`,
    );

    return {
      ok: true,
      status: 201,
      body: {
        filename,
        key: uploaded.key,
        url: uploaded.url,
        size: uploaded.size,
        mimetype: uploaded.mimetype,
      },
    };
  } catch (error) {
    // Único punto de limpieza y de mapeo de errores
    if (uploaded) {
      await removeUploadedImage(uploaded.key).catch((e) =>
        logger.error(`[upload] cleanup failure key=${uploaded!.key}`, e),
      );
    }
    logger.error(`[upload] failure key=${key} durationMs=${Date.now() - startedAt}`, error);
    return toErrorResult(error, "No se pudo guardar el archivo");
  }
}
