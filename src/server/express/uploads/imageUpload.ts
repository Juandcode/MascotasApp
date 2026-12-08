import { randomUUID } from "node:crypto";
import { deleteImage, uploadImage, type UploadedImage } from "../../infrastructure/tigris.ts";
import {
  analizarFoto,
  analizarFotos,
  UMBRAL_MISMO_ANIMAL,
  type ResultadoMultiple,
} from "../services/analisys.ts";
import {
  createPhotoLostPet,
  deletePhotoLostPet,
  findPhotoOfUserPet,
  maxSimilarityWithPetPhotos,
  replacePhotoLostPet,
} from "../services/photoPetLost.ts";
import { AppError, attempt, ErrorResult, Errors, toErrorResult } from "../../../helpers/errors.ts";
import { logger } from "../../../helpers/logger.ts";
import { stripImageMetadata } from "./imageMetadata.ts";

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
      body: {
        photoId: string;
        filename: string;
        key: string;
        url: string;
        size: number;
        mimetype: string;
      };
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

/**
 * Re-encode the image to remove EXIF/XMP/GPS metadata before analyzing and
 * storing it. Re-validates the result so only a real image of the declared
 * type reaches Tigris.
 */
async function sanitizeUpload(buffer: Buffer, mimetype: string): Promise<Buffer> {
  const sanitized = await attempt(
    () => stripImageMetadata(buffer, mimetype),
    (cause) => Errors.badRequest("No se pudo procesar la imagen", cause),
  );

  if (sanitized.length === 0 || sanitized.length > MAX_FILE_SIZE_BYTES) {
    throw Errors.badRequest("La imagen procesada supera el máximo de 15 MB");
  }

  if (sniffImageMimeType(sanitized) !== mimetype) {
    throw Errors.internal("La imagen procesada no es válida");
  }

  return sanitized;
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
    // 0. Limpiar metadatos (EXIF/GPS) y re-encodear antes de analizar y guardar
    const sanitized = await sanitizeUpload(input.buffer, validation.mimetype);

    // 1. Análisis
    const analysis = await attempt(
      () =>
        analizarFoto(new Blob([new Uint8Array(sanitized)], { type: validation.mimetype }), {
          conEmbedding: true,
        }),
      (cause) => Errors.upstream("No se pudo analizar la imagen", cause),
    );

    if (!analysis.esAnimal) {
      throw Errors.unprocessable("La imagen no contiene un animal");
    }

    // 1b. ¿Se parece a las fotos que esta mascota ya tiene guardadas?
    const embedding = analysis.embedding;
    if (embedding) {
      const similarity = await attempt(
        () => maxSimilarityWithPetPhotos(input.idPet, embedding),
        (cause) => Errors.internal("No se pudo verificar la imagen", cause),
      );
      if (similarity !== null && similarity < UMBRAL_MISMO_ANIMAL) {
        logger.log(`[upload] rejected reason=different-animal similarity=${similarity.toFixed(3)}`);
        throw Errors.unprocessable(
          "La imagen no parece ser de la misma mascota que las fotos ya guardadas",
        );
      }
    }

    // 2. Storage
    uploaded = await attempt(
      () => uploadImage(key, sanitized, validation.mimetype),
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
        photoId: persisted.photo.id,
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

// =====================================================================
// SUBIDA DE VARIAS FOTOS (1 a MAX_FILES_MULTIPLE) DE LA MISMA MASCOTA
// No modifica processImageUpload: es un flujo nuevo que reutiliza sus mismas piezas.
// =====================================================================
export const MAX_FILES_MULTIPLE = 6;
export const UPLOAD_FIELD_MULTIPLE = "files";
export const MAX_REQUEST_SIZE_BYTES_MULTIPLE =
  MAX_FILE_SIZE_BYTES * MAX_FILES_MULTIPLE + 1024 * 1024;

export type MultipleImageUploadInput = {
  files: { buffer: Buffer; mimetype: string }[];
  idUser: string;
  idPet: string;
};

type StoredPhoto = UploadedImageMetadata & { photoId: string };
type SkippedPhoto = { index: number; reason: string; similarity?: number };

// Resumen del análisis conjunto de todas las fotos
type AnalysisSummary = Pick<
  ResultadoMultiple,
  | "tipo"
  | "fotosAnalizadas"
  | "raza"
  | "razasProbables"
  | "concordanciaRaza"
  | "color"
  | "confianzaColor"
  | "concordanciaColor"
>;

export type MultipleImageUploadResult =
  | {
      ok: true;
      status: 201;
      body: { photos: StoredPhoto[]; skipped: SkippedPhoto[]; analysis: AnalysisSummary };
    }
  | ErrorResult;

// Guarda UNA foto (storage + base de datos). Si falla la base de datos, borra el archivo subido.
async function storePhoto(params: {
  buffer: Buffer;
  mimetype: string;
  extension: string;
  idUser: string;
  idPet: string;
  embedding: number[];
}): Promise<{ ok: true; photo: StoredPhoto } | { ok: false; reason: string }> {
  const filename = `${formatUploadDate(new Date())}_${randomUUID()}${params.extension}`;
  const key = `uploads/${params.idUser}/${params.idPet}/${filename}`;
  let uploaded: UploadedImage | undefined;

  try {
    uploaded = await attempt(
      () => uploadImage(key, params.buffer, params.mimetype),
      (cause) => Errors.internal("No se pudo guardar el archivo", cause),
    );

    const persisted = await attempt(
      () =>
        createPhotoLostPet({
          key: uploaded!.key,
          url: uploaded!.url,
          petId: params.idPet,
          idUser: params.idUser,
          embedding: params.embedding,
        }),
      (cause) => Errors.internal("No se pudo guardar el archivo", cause),
    );

    if (!persisted.ok) {
      throw new AppError(persisted.status, persisted.error);
    }

    return {
      ok: true,
      photo: {
        photoId: persisted.photo.id,
        filename,
        key: uploaded.key,
        url: uploaded.url,
        size: uploaded.size,
        mimetype: uploaded.mimetype,
      },
    };
  } catch (error) {
    if (uploaded) {
      await removeUploadedImage(uploaded.key);
    }
    logger.error(`[upload] photo failure key=${key}`, error);
    return { ok: false, reason: "No se pudo guardar el archivo" };
  }
}

export async function processImagesUpload(
  input: MultipleImageUploadInput,
): Promise<MultipleImageUploadResult> {
  const startedAt = Date.now();

  if (input.files.length === 0) {
    return { ok: false, status: 400, error: "No se recibió ninguna imagen" };
  }

  // 1. Validar el formato de TODAS las fotos (si una es inválida, se rechaza la solicitud)
  const validas: { index: number; buffer: Buffer; mimetype: string; extension: string }[] = [];
  for (const [index, file] of input.files.entries()) {
    const validation = validateImageInput({
      buffer: file.buffer,
      mimetype: file.mimetype,
      idUser: input.idUser,
      idPet: input.idPet,
    });
    if (!validation.ok) {
      logger.log(`[upload] rejected index=${index} reason=${validation.error}`);
      return { ok: false, status: 400, error: `Foto ${index + 1}: ${validation.error}` };
    }

    let sanitized: Buffer;
    try {
      sanitized = await sanitizeUpload(file.buffer, validation.mimetype);
    } catch (error) {
      const result = toErrorResult(error, "No se pudo procesar la imagen");
      logger.log(`[upload] rejected index=${index} reason=${result.error}`);
      return { ok: false, status: result.status, error: `Foto ${index + 1}: ${result.error}` };
    }

    validas.push({
      index,
      buffer: sanitized,
      mimetype: validation.mimetype,
      extension: validation.extension,
    });
  }

  try {
    // 2. Análisis conjunto: tipo, raza y color combinados + un embedding por foto
    const analysis = await attempt(
      () =>
        analizarFotos(
          validas.map((v) => new Blob([new Uint8Array(v.buffer)], { type: v.mimetype })),
          { conEmbedding: true },
        ),
      (cause) => Errors.upstream("No se pudieron analizar las imágenes", cause),
    );

    if (!analysis.esAnimal) {
      throw Errors.unprocessable("Las imágenes no contienen un animal");
    }

    if (analysis.fotosDescartadas.length > 0)
      throw Errors.internal("Las imagenes no parecen ser de la misma mascota.");

    // Las fotos sin animal o de otra especie se omiten (no se guardan)
    const skipped: SkippedPhoto[] = analysis.fotosDescartadas.map((d) => ({
      index: validas[d.indice].index,
      reason: d.motivo,
      similarity: d.similitud,
    }));

    /*let msg = "";
    for (const skipped1 of skipped) {
      msg += `La imagen de la posicion ${skipped1.index + 1} no parece del mismo animal.`;
    }

    if (analysis.fotosDescartadas.length > 0) throw Errors.internal(msg);*/

    // 3. Comparar con las fotos que la mascota YA tiene guardadas (si tiene)
    const aceptadas: { foto: (typeof validas)[number]; embedding: number[] }[] = [];
    for (const item of analysis.embeddings ?? []) {
      const foto = validas[item.indice];
      const similarity = await attempt(
        () => maxSimilarityWithPetPhotos(input.idPet, item.embedding),
        (cause) => Errors.internal("No se pudo verificar la mascota", cause),
      );
      if (similarity !== null && similarity < UMBRAL_MISMO_ANIMAL) {
        skipped.push({
          index: foto.index,
          reason: "No parece ser la misma mascota que las fotos ya guardadas",
          similarity: Number(similarity.toFixed(3)),
        });
      } else {
        aceptadas.push({ foto, embedding: item.embedding });
      }
    }

    if (aceptadas.length === 0) {
      throw Errors.unprocessable("Ninguna de las fotos parece ser de esta mascota");
    }

    // 4. Guardar cada foto aceptada (storage + base de datos), una por una
    const photos: StoredPhoto[] = [];
    for (const { foto, embedding } of aceptadas) {
      const stored = await storePhoto({
        buffer: foto.buffer,
        mimetype: foto.mimetype,
        extension: foto.extension,
        idUser: input.idUser,
        idPet: input.idPet,
        embedding,
      });

      if (stored.ok) {
        photos.push(stored.photo);
      } else {
        skipped.push({ index: foto.index, reason: stored.reason });
      }
    }

    if (photos.length === 0) {
      throw Errors.internal("No se pudo guardar ninguna imagen");
    }

    skipped.sort((a, b) => a.index - b.index);

    logger.log(
      `[upload] multiple success saved=${photos.length} skipped=${skipped.length} durationMs=${Date.now() - startedAt}`,
    );

    return {
      ok: true,
      status: 201,
      body: {
        photos,
        skipped,
        analysis: {
          tipo: analysis.tipo,
          fotosAnalizadas: analysis.fotosAnalizadas,
          raza: analysis.raza,
          razasProbables: analysis.razasProbables,
          concordanciaRaza: analysis.concordanciaRaza,
          color: analysis.color,
          confianzaColor: analysis.confianzaColor,
          concordanciaColor: analysis.concordanciaColor,
        },
      },
    };
  } catch (error) {
    logger.error(`[upload] multiple failure durationMs=${Date.now() - startedAt}`, error);
    return toErrorResult(error, "No se pudieron guardar las imágenes");
  }
}

// =====================================================================
// REEMPLAZAR una foto ya guardada (PUT /:idUser/:idPet/:idPhoto)
// Sirve para corregir una foto equivocada. La foto vieja no cuenta en la comparación.
// Orden seguro: sube la nueva -> actualiza la base de datos -> recién ahí borra la vieja.
// =====================================================================
type ImageReplaceResult =
  { ok: true; status: 200; body: UploadedImageMetadata & { photoId: string } } | ErrorResult;

export async function processImageReplace(
  input: ImageUploadInput & { idPhoto: string },
): Promise<ImageReplaceResult> {
  const validation = validateImageInput(input);
  if (!validation.ok) {
    logger.log(`[upload] replace rejected reason=${validation.error}`);
    return { ok: false, status: 400, error: validation.error };
  }

  // Siempre una key NUEVA: nunca se sobrescribe el archivo anterior
  const filename = `${formatUploadDate(new Date())}_${randomUUID()}${validation.extension}`;
  const key = `uploads/${input.idUser}/${input.idPet}/${filename}`;
  const startedAt = Date.now();

  let uploaded: UploadedImage | undefined;

  try {
    // 0. Limpiar metadatos (EXIF/GPS) y re-encodear antes de analizar y guardar
    const sanitized = await sanitizeUpload(input.buffer, validation.mimetype);

    // 1. La foto debe existir y ser de esa mascota / usuario
    const found = await attempt(
      () =>
        findPhotoOfUserPet({ photoId: input.idPhoto, petId: input.idPet, idUser: input.idUser }),
      (cause) => Errors.internal("No se pudo buscar la foto", cause),
    );
    if (!found.ok) {
      throw new AppError(found.status, found.error);
    }

    // 2. Analizar la foto nueva
    const analysis = await attempt(
      () =>
        analizarFoto(new Blob([new Uint8Array(sanitized)], { type: validation.mimetype }), {
          conEmbedding: true,
        }),
      (cause) => Errors.upstream("No se pudo analizar la imagen", cause),
    );
    if (!analysis.esAnimal) {
      throw Errors.unprocessable("La imagen no contiene un animal");
    }
    const embedding = analysis.embedding;
    if (!embedding) {
      throw Errors.internal("No se pudo calcular la huella de la imagen");
    }

    // 3. Comparar con las DEMÁS fotos de la mascota (sin contar la que se reemplaza)
    const similarity = await attempt(
      () => maxSimilarityWithPetPhotos(input.idPet, embedding, { excludePhotoId: input.idPhoto }),
      (cause) => Errors.internal("No se pudo verificar la imagen", cause),
    );
    if (similarity !== null && similarity < UMBRAL_MISMO_ANIMAL) {
      logger.log(
        `[upload] replace rejected reason=different-animal similarity=${similarity.toFixed(3)}`,
      );
      throw Errors.unprocessable("La imagen no parece ser de la misma mascota que las demás fotos");
    }

    // 4. Subir la nueva
    uploaded = await attempt(
      () => uploadImage(key, sanitized, validation.mimetype),
      (cause) => Errors.internal("No se pudo guardar el archivo", cause),
    );

    // 5. Actualizar la base de datos (key, url y embedding)
    await attempt(
      () =>
        replacePhotoLostPet({
          photoId: input.idPhoto,
          key: uploaded!.key,
          url: uploaded!.url,
          embedding,
        }),
      (cause) => Errors.internal("No se pudo actualizar la foto", cause),
    );

    // A partir de aquí la foto nueva ya es la oficial: no se hace rollback de ella
    const saved = uploaded;
    uploaded = undefined;

    // 6. Borrar el archivo anterior (si falla, solo se registra: la respuesta sigue siendo exitosa)
    try {
      await deleteImage(found.photo.key);
    } catch (e) {
      logger.error(
        `[upload] replace: no se pudo borrar el archivo anterior key=${found.photo.key}`,
        e,
      );
    }

    logger.log(
      `[upload] replace success photoId=${input.idPhoto} key=${saved.key} durationMs=${Date.now() - startedAt}`,
    );

    return {
      ok: true,
      status: 200,
      body: {
        photoId: input.idPhoto,
        filename,
        key: saved.key,
        url: saved.url,
        size: saved.size,
        mimetype: saved.mimetype,
      },
    };
  } catch (error) {
    if (uploaded) {
      await removeUploadedImage(uploaded.key);
    }
    logger.error(`[upload] replace failure key=${key} durationMs=${Date.now() - startedAt}`, error);
    return toErrorResult(error, "No se pudo reemplazar la foto");
  }
}

// =====================================================================
// ELIMINAR una foto (DELETE /:idUser/:idPet/:idPhoto)
// Necesario cuando las fotos guardadas están mal y ya no sirven de referencia.
// =====================================================================
type PhotoDeleteResult =
  { ok: true; status: 200; body: { photoId: string; deleted: true } } | ErrorResult;

export async function processPhotoDelete(input: {
  idUser: string;
  idPet: string;
  idPhoto: string;
}): Promise<PhotoDeleteResult> {
  try {
    const result = await attempt(
      () =>
        deletePhotoLostPet({ photoId: input.idPhoto, petId: input.idPet, idUser: input.idUser }),
      (cause) => Errors.internal("No se pudo eliminar la foto", cause),
    );
    if (!result.ok) {
      throw new AppError(result.status, result.error);
    }

    // Primero la base de datos, después el archivo: si el borrado falla, solo queda un archivo huérfano
    try {
      await deleteImage(result.key);
    } catch (e) {
      logger.error(`[upload] delete: no se pudo borrar el archivo key=${result.key}`, e);
    }

    logger.log(`[upload] delete success photoId=${input.idPhoto}`);
    return { ok: true, status: 200, body: { photoId: input.idPhoto, deleted: true } };
  } catch (error) {
    logger.error(`[upload] delete failure photoId=${input.idPhoto}`, error);
    return toErrorResult(error, "No se pudo eliminar la foto");
  }
}
