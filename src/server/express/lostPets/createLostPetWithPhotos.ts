import type { PrismaClient, User } from "../../../generated/prisma/client.ts";
import { toErrorResult, type HttpErrorStatus } from "../../../helpers/errors.ts";
import { logger } from "../../../helpers/logger.ts";
import { prisma } from "../../infrastructure/prisma.ts";
import { deleteImage } from "../../infrastructure/tigris.ts";
import {
  MAX_FILES_MULTIPLE,
  MAX_REQUEST_SIZE_BYTES_MULTIPLE,
  processImagesUpload,
  type MultipleImageUploadResult,
} from "../uploads/imageUpload.ts";
import { createPetLost, type PetLostWithUser } from "../services/petLost.ts";

type MultipleUploadBody = Extract<MultipleImageUploadResult, { ok: true }>["body"];

/** Tope del cuerpo completo: las imágenes más el espacio de los campos de texto. */
export const MAX_REQUEST_SIZE_BYTES_LOST_PET = MAX_REQUEST_SIZE_BYTES_MULTIPLE + 1024 * 1024;

export const MAX_FILES_LOST_PET = MAX_FILES_MULTIPLE;

export type CreateLostPetWithPhotosInput = {
  /** Campos crudos de la mascota; `createPetLost` los valida con zod. */
  pet: unknown;
  files: { buffer: Buffer; mimetype: string }[];
  /** Usuario local aprovisionado a partir del token. */
  user: Pick<User, "id" | "email">;
  db?: PrismaClient;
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
      /** `true` si la mascota creada se eliminó tras fallar la subida. */
      rolledBack: boolean;
      fieldErrors?: Record<string, string[] | undefined>;
    };

/**
 * Deshace la creación: borra la mascota (y sus filas de fotos en cascada) y
 * después los objetos de Tigris. Primero la base de datos y luego el storage,
 * igual que el resto de los borrados: si falla el storage solo quedan objetos
 * huérfanos, nunca filas apuntando a archivos que ya no existen.
 */
export async function rollbackLostPet(petId: string, db: PrismaClient = prisma): Promise<boolean> {
  try {
    const photos = await db.photoPetLost.findMany({
      where: { petId },
      select: { key: true },
    });

    await db.petLost.delete({ where: { id: petId } });

    for (const photo of photos) {
      try {
        await deleteImage(photo.key);
      } catch (error) {
        logger.error(`[lost-pet] rollback storage failure key=${photo.key}`, error);
      }
    }

    logger.log(`[lost-pet] rollback petId=${petId} photos=${photos.length}`);
    return true;
  } catch (error) {
    logger.error(`[lost-pet] rollback failure petId=${petId}`, error);
    return false;
  }
}

/**
 * Crea la mascota perdida y sube sus fotos como una sola operación.
 *
 * Si la subida falla, la mascota (y cualquier foto que se hubiera alcanzado a
 * guardar) se elimina, para que el cliente nunca quede con una mascota sin
 * fotos. Si la subida tiene éxito, aunque alguna foto se descarte, todo se
 * conserva.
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

  const created = await createPetLost(input.pet, input.user, db);

  if (!created.ok) {
    return {
      ok: false,
      status: created.status,
      error: created.error,
      fieldErrors: created.fieldErrors,
      rolledBack: false,
    };
  }

  let upload: MultipleImageUploadResult;
  try {
    upload = await processImagesUpload({
      files: input.files,
      idUser: input.user.id,
      idPet: created.pet.id,
    });
  } catch (error) {
    upload = toErrorResult(error, "No se pudieron guardar las imágenes");
  }

  if (!upload.ok) {
    const rolledBack = await rollbackLostPet(created.pet.id, db);
    return { ok: false, status: upload.status, error: upload.error, rolledBack };
  }

  logger.log(
    `[lost-pet] created petId=${created.pet.id} saved=${upload.body.photos.length} skipped=${upload.body.skipped.length}`,
  );

  return { ok: true, status: 201, body: { pet: created.pet, ...upload.body } };
}
