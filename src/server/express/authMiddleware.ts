import type { NextFunction, Request, Response } from "express";
import { AuthenticationError, resolveAuthFromHeader } from "../auth/clerk.ts";
import { logger } from "../../helpers/logger.ts";

/**
 * `/graphql` se puede consumir como endpoint público, tanto por `GET` como por
 * `POST`: si llega un token inválido o expirado (por ejemplo uno viejo que el
 * cliente conserva), la petición continúa como anónima y cada resolver decide
 * con `requireAuth`. Las subidas (`/api/upload`) siguen exigiendo token válido.
 *
 * Se compara contra `baseUrl` porque dentro de un middleware montado con
 * `app.use("/graphql", ...)` Express reescribe `request.path` a `/`.
 */
function allowsAnonymous(request: Request): boolean {
  return request.baseUrl === "/graphql";
}

function requestPath(request: Request): string {
  return request.originalUrl.split("?")[0] || request.baseUrl;
}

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
      if (allowsAnonymous(request)) {
        request.auth = null;
        logger.debug(
          `[auth] ignored ${request.method} ${requestPath(request)} reason=${error.reason}`,
        );
        next();
        return;
      }

      logger.debug(
        `[auth] rejected ${request.method} ${requestPath(request)} reason=${error.reason}`,
      );
      response.status(error.status).json({ error: error.message });
      return;
    }

    next(error);
  }
}
