import type { HttpHandler } from "@azure/functions";
import {
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_MULTIPLE,
  UPLOAD_FIELD_MULTIPLE,
} from "../express/uploads/imageUpload.ts";
import {
  MAX_REQUEST_SIZE_BYTES_LOST_PET,
  createLostPetWithPhotos,
} from "../express/routes/lostPets/createLostPetWithPhotos.ts";
import { normalizePetFields } from "../express/services/petLost.ts";
import { logger } from "../../helpers/logger.ts";
import { authorizeUpload, createRejecter, isFile } from "./uploadHandler.ts";

const MAX_REQUEST_LABEL = `${(MAX_FILE_SIZE_BYTES / (1024 * 1024)) * MAX_FILES_MULTIPLE} MB`;

/**
 * Crea la mascota perdida y sube sus fotos en una sola petición, con rollback
 * si la subida falla. Misma lógica que `POST /api/pets/lost` en Express.
 *
 * Ruta: `POST /api/pets/lost`, `multipart/form-data`, campo `files`.
 */
export const lostPetHandler: HttpHandler = async (request, context) => {
  const startedAt = Date.now();
  logger.log(
    `[http] pets lost method=${request.method} path=${request.url.split("?")[0]} invocationId=${context.invocationId} contentLength=${request.headers.get("content-length") ?? "unknown"}`,
  );

  const reject = createRejecter(context, startedAt);

  const authorization = await authorizeUpload(request, reject);
  if (!authorization.ok) {
    return authorization.response;
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return reject("El Content-Type debe ser multipart/form-data");
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_SIZE_BYTES_LOST_PET) {
    return reject(`La solicitud supera el máximo de ${MAX_REQUEST_LABEL}`);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return reject("Formulario multipart inválido");
  }

  const files = formData.getAll(UPLOAD_FIELD_MULTIPLE).filter(isFile);

  if (files.length === 0) {
    return reject(`Debes enviar al menos un archivo en el campo "${UPLOAD_FIELD_MULTIPLE}"`);
  }

  if (files.length > MAX_FILES_MULTIPLE) {
    return reject("Enviaste más archivos de los permitidos");
  }

  for (const file of files) {
    if (file.size === 0) {
      return reject("Uno de los archivos está vacío");
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return reject("El archivo supera el máximo de 15 MB");
    }
  }

  const fields: Record<string, unknown> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string") {
      fields[key] = value;
    }
  }

  const buffers = await Promise.all(
    files.map(async (file) => ({
      buffer: Buffer.from(await file.arrayBuffer()),
      mimetype: file.type,
    })),
  );

  const result = await createLostPetWithPhotos({
    pet: normalizePetFields(fields),
    files: buffers,
    user: authorization.user,
  });

  logger.log(
    `[http] pets lost response status=${result.status} invocationId=${context.invocationId} durationMs=${Date.now() - startedAt} rolledBack=${result.ok ? false : result.rolledBack}`,
  );

  if (!result.ok) {
    return {
      status: result.status,
      jsonBody: {
        error: result.error,
        ...(result.fieldErrors ? { validationErrors: result.fieldErrors } : {}),
        ...(result.rolledBack ? { rolledBack: true } : {}),
      },
    };
  }

  return { status: result.status, jsonBody: result.body };
};
