import { randomUUID } from "node:crypto";
import type { User } from "../../../db/models.ts";
import { toErrorResult, type HttpErrorStatus } from "../../../../helpers/errors.ts";
import { logger } from "../../../../helpers/logger.ts";
import { prisma, type Db } from "../../../infrastructure/prisma.ts";
import { deleteImage } from "../../../infrastructure/tigris.ts";
import {
  MAX_FILES_MULTIPLE,
  MAX_REQUEST_SIZE_BYTES_MULTIPLE,
  prepareImagesUpload,
  type PrepareImagesUploadResult,
  type StoredPhoto,
} from "../../uploads/imageUpload.ts";
import {
  insertPetLost,
  validateCreatePetLostInput,
  type PetLostWithUser,
} from "../../services/petLost.ts";
import { insertPhotoLostPet } from "../../services/photoPetLost.ts";
import { insertPetLostAnalysis } from "../../services/petLostAnalysis.ts";

type PreparedOkBody = Extract<PrepareImagesUploadResult, { ok: true }>["body"];
type MultipleUploadBody = {
  photos: StoredPhoto[];
  skipped: PreparedOkBody["skipped"];
  analysis: PreparedOkBody["analysis"];
};

/** Tope del cuerpo completo: las imágenes más el espacio de los campos de texto. */
export const MAX_REQUEST_SIZE_BYTES_LOST_PET = MAX_REQUEST_SIZE_BYTES_MULTIPLE + 1024 * 1024;

export const MAX_FILES_LOST_PET = MAX_FILES_MULTIPLE;

export type CreateLostPetWithPhotosInput = {
  /** Campos crudos de la mascota; se validan con zod antes de subir nada. */
  pet: unknown;
  files: { buffer: Buffer; mimetype: string }[];
  /** Usuario local aprovisionado a partir del token. */
  user: Pick<User, "id" | "email">;
  db?: Db;
};

export type CreateLostPetWithPhotosResult =
  | {
      ok: true;
      status: 201;
      body: { pet: PetLostWithUser } & MultipleUploadBody;
    }
  | {
      ok: false;
      status: HttpErrorStatus;
      error: string;
      /**
       * `true` si la transacción se revirtió y los objetos ya subidos a Tigris
       * se eliminaron (no quedó nada persistido).
       */
      rolledBack: boolean;
      fieldErrors?: Record<string, string[] | undefined>;
    };

/**
 * Borra de Tigris los objetos subidos antes de que falle la transacción.
 * Devuelve `true` si se eliminaron todos; `false` si alguno falló (queda
 * huérfano y solo se registra en el log).
 */
async function cleanupUploadedPhotos(photos: { key: string }[]): Promise<boolean> {
  let ok = true;

  for (const photo of photos) {
    try {
      await deleteImage(photo.key);
      logger.log(`[lost-pet] rollback storage key=${photo.key}`);
    } catch (error) {
      ok = false;
      logger.error(`[lost-pet] rollback storage failure key=${photo.key}`, error);
    }
  }

  return ok;
}

/**
 * Crea la mascota perdida y sus fotos como una sola operación.
 *
 * El análisis y la subida a Tigris ocurren antes de escribir en la base de
 * datos (para no mantener una transacción abierta durante trabajo de red). El
 * alta de `PetLost`, de su fila `PetLostAnalysis` (1 a 1 con las 3 razas
 * probables y el color) y de todas las filas `PhotoPetLost` (con su embedding)
 * se hace en UNA sola transacción: o se confirman todas juntas o ninguna.
 *
 * Si la transacción falla, se eliminan los objetos ya subidos a Tigris. Si falla
 * el análisis o la subida, no se escribió nada en la base de datos.
 */
export async function createLostPetWithPhotos(
  input: CreateLostPetWithPhotosInput,
): Promise<CreateLostPetWithPhotosResult> {
  const db = input.db ?? prisma;

  if (input.files.length === 0) {
    return {
      ok: false,
      status: 400,
      error: "Debes enviar al menos una imagen de la mascota",
      rolledBack: false,
    };
  }

  // 1. Validar la mascota antes de procesar o subir imágenes
  const parsedPet = validateCreatePetLostInput(input.pet);

  if (!parsedPet.ok) {
    return {
      ok: false,
      status: parsedPet.status,
      error: parsedPet.error,
      fieldErrors: parsedPet.fieldErrors,
      rolledBack: false,
    };
  }

  const petId = randomUUID();

  // 2. Validar, analizar y subir las fotos a Tigris sin tocar la base de datos.
  //    La mascota todavía no existe, así que no hay fotos previas que comparar.
  let prepared: PrepareImagesUploadResult;
  try {
    prepared = await prepareImagesUpload({
      files: input.files,
      idUser: input.user.id,
      idPet: petId,
      checkExistingPhotos: false,
    });
  } catch (error) {
    prepared = toErrorResult(error, "No se pudieron guardar las imágenes");
  }

  if (!prepared.ok) {
    return { ok: false, status: prepared.status, error: prepared.error, rolledBack: false };
  }

  // 3. Alta atómica: PetLost + su análisis (1 a 1) + todas las filas
  //    PhotoPetLost (y embeddings)
  const storedPhotos: StoredPhoto[] = [];
  let createdPet: PetLostWithUser | undefined;

  try {
    await db.transaction(async (tx) => {
      const pet = await insertPetLost(parsedPet.data, input.user, tx, petId);
      createdPet = pet;

      await insertPetLostAnalysis({ petId, analysis: prepared.body.analysis }, tx);

      for (const photo of prepared.body.photos) {
        const row = await insertPhotoLostPet(
          {
            key: photo.key,
            url: photo.url,
            petId,
            embedding: photo.embedding,
          },
          tx,
        );

        storedPhotos.push({
          photoId: row.id,
          filename: photo.filename,
          key: photo.key,
          url: photo.url,
          size: photo.size,
          mimetype: photo.mimetype,
        });
      }
    });
  } catch (error) {
    logger.error(`[lost-pet] transaction failure petId=${petId}`, error);
    const rolledBack = await cleanupUploadedPhotos(prepared.body.photos);

    return {
      ok: false,
      status: 500,
      error: "No se pudieron guardar la mascota y sus fotos",
      rolledBack,
    };
  }

  logger.log(
    `[lost-pet] created petId=${petId} saved=${storedPhotos.length} skipped=${prepared.body.skipped.length}`,
  );

  return {
    ok: true,
    status: 201,
    body: {
      pet: createdPet!,
      photos: storedPhotos,
      skipped: prepared.body.skipped,
      analysis: prepared.body.analysis,
    },
  };
}
