import type { NextFunction, Request, Response } from "express";
import { AuthenticationError, resolveAuthFromHeader } from "../auth/clerk.ts";
import { logger } from "../../helpers/logger.ts";

/**
 * Lee `Authorization: Bearer <token>`, verifica el token con Clerk y deja la
 * identidad en `request.auth` (`null` si la petición es anónima).
 */
export async function clerkAuthMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    request.auth = await resolveAuthFromHeader(request.headers.authorization);
    next();
  } catch (error) {
    if (error instanceof AuthenticationError) {
      logger.debug(`[auth] rejected reason=${error.reason}`);
      response.status(error.status).json({ error: error.message });
      return;
    }

    next(error);
  }
}
