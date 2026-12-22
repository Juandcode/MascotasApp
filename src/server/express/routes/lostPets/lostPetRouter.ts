import express, { type Request, type Response, type Router } from "express";
import multer from "multer";
import { MAX_FILE_SIZE_BYTES, UPLOAD_FIELD_MULTIPLE } from "../../uploads/imageUpload.ts";
import {
  MAX_FILES_LOST_PET,
  MAX_REQUEST_SIZE_BYTES_LOST_PET,
  createLostPetWithPhotos,
} from "./createLostPetWithPhotos.ts";
import { normalizePetFields } from "../../services/petLost.ts";
import { limitContentLength, uploadErrorMiddleware } from "../../uploads/middleware.ts";
import { logger } from "../../../../helpers/logger.ts";

const uploadMultiple = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE_BYTES, files: MAX_FILES_LOST_PET },
});

/**
 * Crea una mascota perdida y sube sus fotos en una sola petición.
 * Si la subida falla, la mascota creada se elimina (rollback).
 *
 * `multipart/form-data`: campos `name`, `description`, `contact`, `color`,
 * `race`, `status` y de 1 a `MAX_FILES_LOST_PET` archivos en `files`.
 */
export const lostPetRouter: Router = express.Router();

lostPetRouter.post(
  "/lost",
  limitContentLength(
    MAX_REQUEST_SIZE_BYTES_LOST_PET,
    "La solicitud supera el tamaño máximo permitido",
  ),
  uploadMultiple.array(UPLOAD_FIELD_MULTIPLE, MAX_FILES_LOST_PET),
  async (request: Request, response: Response) => {
    const startedAt = Date.now();
    const user = request.user;

    if (!user) {
      logger.log(
        `[lost-pet] rejected status=401 durationMs=${Date.now() - startedAt} reason=missing-user`,
      );
      response.status(401).json({ error: "Debes iniciar sesión para realizar esta acción" });
      return;
    }

    const files = (request.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) {
      logger.log(
        `[lost-pet] rejected status=400 durationMs=${Date.now() - startedAt} reason=missing-files`,
      );
      response
        .status(400)
        .json({ error: `Debes enviar al menos una imagen en el campo "${UPLOAD_FIELD_MULTIPLE}"` });
      return;
    }
    console.log(normalizePetFields((request.body ?? {}) as Record<string, unknown>));

    const result = await createLostPetWithPhotos({
      pet: normalizePetFields((request.body ?? {}) as Record<string, unknown>),
      files: files.map((file) => ({ buffer: file.buffer, mimetype: file.mimetype })),
      user,
    });

    logger.log(
      `[lost-pet] response status=${result.status} durationMs=${Date.now() - startedAt} rolledBack=${result.ok ? false : result.rolledBack}`,
    );

    if (!result.ok) {
      response.status(result.status).json({
        error: result.error,
        ...(result.fieldErrors ? { validationErrors: result.fieldErrors } : {}),
        ...(result.rolledBack ? { rolledBack: true } : {}),
      });
      return;
    }

    response.status(result.status).json(result.body);
  },
);

lostPetRouter.use(uploadErrorMiddleware);
