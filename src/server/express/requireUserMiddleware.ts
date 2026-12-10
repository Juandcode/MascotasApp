import type { NextFunction, Request, Response } from "express";
import { GraphQLError } from "graphql";
import { requireCurrentUser } from "../auth/currentUser.ts";
import { prisma } from "../infrastructure/prisma.ts";
import { logger } from "../../helpers/logger.ts";

const DEFAULT_ERROR_STATUS = 401;

/**
 * Exige una identidad verificada y aprovisiona la fila local `user` a partir
 * del token de Clerk, dejándola en `request.user`.
 *
 * Reutiliza `requireCurrentUser`, que lanza `GraphQLError` con el código y el
 * estado HTTP en `extensions.http.status`; aquí se traduce a una respuesta
 * Express normal para que `/api/upload` no dependa de Apollo.
 */
export async function requireUserMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  try {
    request.user = await requireCurrentUser({ db: prisma, auth: request.auth });
    next();
  } catch (error) {
    if (error instanceof GraphQLError) {
      const status =
        (error.extensions?.http as { status?: number } | undefined)?.status ??
        DEFAULT_ERROR_STATUS;
      logger.debug(
        `[auth] rejected ${request.method} ${request.originalUrl.split("?")[0]} status=${status} code=${String(error.extensions?.code ?? "UNAUTHENTICATED")}`,
      );
      response.status(status).json({ error: error.message });
      return;
    }

    next(error);
  }
}
