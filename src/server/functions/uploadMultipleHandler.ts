import type { HttpHandler } from "@azure/functions";
import { z } from "zod";
import {
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_MULTIPLE,
  MAX_REQUEST_SIZE_BYTES_MULTIPLE,
  UPLOAD_FIELD_MULTIPLE,
  processImagesUpload,
} from "../express/uploads/imageUpload.ts";
import { logger } from "../../helpers/logger.ts";
import { authorizeUpload, createRejecter, isFile } from "./uploadHandler.ts";

const MAX_REQUEST_LABEL = `${(MAX_FILE_SIZE_BYTES / (1024 * 1024)) * MAX_FILES_MULTIPLE} MB`;

/**
 * Variante de `uploadHandler` para varias fotos de la misma mascota.
 * Ruta: `POST /api/upload/{idPet}/multiple`, campo `files`.
 */
export const uploadMultipleHandler: HttpHandler = async (request, context) => {
  const startedAt = Date.now();
  logger.log(
    `[http] upload multiple method=${request.method} path=${request.url.split("?")[0]} invocationId=${context.invocationId} contentLength=${request.headers.get("content-length") ?? "unknown"}`,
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

  const parsedIdPet = z.uuid().safeParse(request.params.idPet);
  if (!parsedIdPet.success) {
    return reject("El id de mascota no es válido");
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_SIZE_BYTES_MULTIPLE) {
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

  const buffers = await Promise.all(
    files.map(async (file) => ({
      buffer: Buffer.from(await file.arrayBuffer()),
      mimetype: file.type,
    })),
  );

  const result = await processImagesUpload({
    files: buffers,
    idUser: authorization.user.id,
    idPet: parsedIdPet.data,
  });

  logger.log(
    `[http] upload multiple response status=${result.status} invocationId=${context.invocationId} durationMs=${Date.now() - startedAt}`,
  );

  if (!result.ok) {
    return { status: result.status, jsonBody: { error: result.error } };
  }

  return { status: result.status, jsonBody: result.body };
};
