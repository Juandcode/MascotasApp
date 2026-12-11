import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { logger } from "../../../helpers/logger.ts";

// Rechaza solicitudes demasiado grandes antes de leer el cuerpo
export function limitContentLength(maxBytes: number, message: string) {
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

// Traduce los errores de multer a respuestas 400 con un mensaje estable
export function uploadErrorMiddleware(
  error: unknown,
  _request: Request,
  response: Response,
  _next: NextFunction,
): void {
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
}
