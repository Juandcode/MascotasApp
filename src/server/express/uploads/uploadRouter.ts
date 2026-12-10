import express, { type NextFunction, type Request, type Response, type Router } from "express";
import multer from "multer";
import { z } from "zod";
import {
  MAX_FILE_SIZE_BYTES,
  MAX_FILES_MULTIPLE,
  MAX_REQUEST_SIZE_BYTES,
  MAX_REQUEST_SIZE_BYTES_MULTIPLE,
  UPLOAD_FIELD,
  UPLOAD_FIELD_MULTIPLE,
  processImageUpload,
  processImagesUpload,
} from "./imageUpload.ts";
import { logger } from "../../../helpers/logger.ts";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE_BYTES, files: 1 },
});

const uploadMultiple = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE_BYTES, files: MAX_FILES_MULTIPLE },
});

// Rechaza solicitudes demasiado grandes antes de leer el cuerpo
function limitContentLength(maxBytes: number, message: string) {
  return (request: Request, response: Response, next: NextFunction): void => {
    const contentLength = Number(request.headers["content-length"] ?? "0");
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      logger.log(
        `[upload] rejected status=400 reason=content-length contentLength=${contentLength}`,
      );
      response.status(400).json({ error: message });
      return;
    }
    next();
  };
}

/**
 * Verifica que el `:idUser` de la ruta corresponda al usuario local del token.
 * Devuelve `true` cuando ya respondió (401 sin usuario, 403 si no coincide).
 */
function rejectIfNotOwner(
  request: Request,
  response: Response,
  startedAt: number,
): boolean {
  const user = request.user;

  if (!user) {
    logger.log(
      `[upload] rejected status=401 durationMs=${Date.now() - startedAt} reason=missing-user`,
    );
    response.status(401).json({ error: "Debes iniciar sesión para realizar esta acción" });
    return true;
  }

  /*if (idUser !== user.id) {
    logger.log(
      `[upload] rejected status=403 durationMs=${Date.now() - startedAt} reason=user-mismatch`,
    );
    response.status(403).json({ error: "No puedes subir fotos para otro usuario" });
    return true;
  }*/

  return false;
}

export const uploadRouter: Router = express.Router();

uploadRouter.post(
  "/:idPet/single",
  limitContentLength(MAX_REQUEST_SIZE_BYTES, "El archivo supera el máximo de 15 MB"),
  upload.single(UPLOAD_FIELD),
  async (request: Request, response: Response) => {
    const startedAt = Date.now();

    /*const parsedIdUser = z.uuid().safeParse(request.params.idUser);
    if (!parsedIdUser.success) {
      logger.log(
        `[upload] rejected status=400 durationMs=${Date.now() - startedAt} reason=invalid-id-user`,
      );
      response.status(400).json({ error: "El id de usuario no es válido" });
      return;
    }*/

    if (rejectIfNotOwner(request, response, startedAt)) {
      return;
    }

    const parsedIdPet = z.uuid().safeParse(request.params.idPet);
    if (!parsedIdPet.success) {
      logger.log(
        `[upload] rejected status=400 durationMs=${Date.now() - startedAt} reason=invalid-id-pet`,
      );
      response.status(400).json({ error: "El id de mascota no es válido" });
      return;
    }

    const file = request.file;

    if (!file) {
      logger.log(
        `[upload] rejected status=400 durationMs=${Date.now() - startedAt} reason=missing-file`,
      );
      response.status(400).json({ error: `Debes enviar un archivo en el campo "${UPLOAD_FIELD}"` });
      return;
    }

    const result = await processImageUpload({
      buffer: file.buffer,
      mimetype: file.mimetype,
      idUser: request.user!.id,
      idPet: parsedIdPet.data,
    });

    logger.log(`[upload] response status=${result.status} durationMs=${Date.now() - startedAt}`);

    if (!result.ok) {
      response.status(result.status).json({ error: result.error });
      return;
    }

    response.status(result.status).json(result.body);
  },
);

// ---------------------------------------------------------------------
// Varias fotos de la misma mascota: POST /:idUser/:idPet/multiple
// Campo del formulario: "files" (hasta MAX_FILES_MULTIPLE archivos)
// ---------------------------------------------------------------------
uploadRouter.post(
  "/:idPet/multiple",
  limitContentLength(
    MAX_REQUEST_SIZE_BYTES_MULTIPLE,
    `La solicitud supera el máximo de ${(MAX_FILE_SIZE_BYTES / (1024 * 1024)) * MAX_FILES_MULTIPLE} MB`,
  ),
  uploadMultiple.array(UPLOAD_FIELD_MULTIPLE, MAX_FILES_MULTIPLE),
  async (request: Request, response: Response) => {
    const startedAt = Date.now();

    /*const parsedIdUser = z.uuid().safeParse(request.params.idUser);
    if (!parsedIdUser.success) {
      logger.log(
        `[upload] rejected status=400 durationMs=${Date.now() - startedAt} reason=invalid-id-user`,
      );
      response.status(400).json({ error: "El id de usuario no es válido" });
      return;
    }*/

    if (rejectIfNotOwner(request, response, startedAt)) {
      return;
    }

    const parsedIdPet = z.uuid().safeParse(request.params.idPet);
    if (!parsedIdPet.success) {
      logger.log(
        `[upload] rejected status=400 durationMs=${Date.now() - startedAt} reason=invalid-id-pet`,
      );
      response.status(400).json({ error: "El id de mascota no es válido" });
      return;
    }

    const files = (request.files as Express.Multer.File[] | undefined) ?? [];

    if (files.length === 0) {
      logger.log(
        `[upload] rejected status=400 durationMs=${Date.now() - startedAt} reason=missing-files`,
      );
      response
        .status(400)
        .json({ error: `Debes enviar al menos un archivo en el campo "${UPLOAD_FIELD_MULTIPLE}"` });
      return;
    }

    const result = await processImagesUpload({
      files: files.map((file) => ({ buffer: file.buffer, mimetype: file.mimetype })),
      idUser: request.user!.id!,
      idPet: parsedIdPet.data,
    });

    logger.log(
      `[upload] multiple response status=${result.status} durationMs=${Date.now() - startedAt}`,
    );

    if (!result.ok) {
      response.status(result.status).json({ error: result.error });
      return;
    }

    response.status(result.status).json(result.body);
  },
);

uploadRouter.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  if (error instanceof multer.MulterError) {
    const message =
      error.code === "LIMIT_FILE_SIZE"
        ? "El archivo supera el máximo de 15 MB"
        : error.code === "LIMIT_FILE_COUNT"
          ? "Enviaste más archivos de los permitidos"
          : error.code === "LIMIT_UNEXPECTED_FILE"
            ? "Campo de archivo no permitido para esta ruta"
            : "Formulario multipart inválido";
    logger.log(`[upload] rejected status=400 reason=${error.code}`);
    response.status(400).json({ error: message });
    return;
  }

  logger.error("[upload] parser failure", error);
  response.status(400).json({ error: "Formulario multipart inválido" });
});