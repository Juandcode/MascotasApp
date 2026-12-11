import type { HttpHandler, HttpResponseInit, InvocationContext } from "@azure/functions";
import { z } from "zod";
import { GraphQLError } from "graphql";
import type { User } from "../../generated/prisma/client.ts";
import {
  MAX_FILE_SIZE_BYTES,
  MAX_REQUEST_SIZE_BYTES,
  UPLOAD_FIELD,
  processImageUpload,
} from "../express/uploads/imageUpload.ts";
import { logger } from "../../helpers/logger.ts";
import { guardRequest } from "./requestGuard.ts";
import { requireCurrentUser } from "../auth/currentUser.ts";
import { prisma } from "../infrastructure/prisma.ts";

export type UploadReject = (error: string, status?: number, reason?: string) => HttpResponseInit;

type UploadAuthorization =
  | { ok: true; user: User }
  | { ok: false; response: HttpResponseInit };

export function createRejecter(context: InvocationContext, startedAt: number): UploadReject {
  return (error: string, status = 400, reason = error): HttpResponseInit => {
    logger.log(
      `[http] upload rejected status=${status} invocationId=${context.invocationId} durationMs=${Date.now() - startedAt} reason=${reason}`,
    );
    return { status, jsonBody: { error } };
  };
}

function statusFromGraphQLError(error: GraphQLError, fallback: number): number {
  const http = error.extensions?.http as { status?: number } | undefined;
  return http?.status ?? fallback;
}

/**
 * Mismo contrato que `clerkAuthMiddleware` + `requireUserMiddleware` en Express:
 * exige token válido, aprovisiona la fila local `user` y la devuelve.
 */
export async function authorizeUpload(
  request: Parameters<HttpHandler>[0],
  reject: UploadReject,
): Promise<UploadAuthorization> {
  const guard = await guardRequest(request, { limiter: "upload", requireAuth: true });

  if (!guard.ok) {
    return { ok: false, response: guard.response };
  }

  if (!guard.auth) {
    return { ok: false, response: reject("Debes iniciar sesión", 401, "missing-auth") };
  }

  try {
    const user = await requireCurrentUser({ db: prisma, auth: guard.auth });
    return { ok: true, user };
  } catch (error) {
    if (error instanceof GraphQLError) {
      return {
        ok: false,
        response: reject(
          error.message,
          statusFromGraphQLError(error, 401),
          "user-provisioning",
        ),
      };
    }

    throw error;
  }
}

export function isFile(value: unknown): value is File {
  return typeof File !== "undefined" && value instanceof File;
}

export const uploadHandler: HttpHandler = async (request, context) => {
  const startedAt = Date.now();
  logger.log(
    `[http] upload method=${request.method} path=${request.url.split("?")[0]} invocationId=${context.invocationId} contentLength=${request.headers.get("content-length") ?? "unknown"}`,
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
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_SIZE_BYTES) {
    return reject("El archivo supera el máximo de 15 MB");
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return reject("Formulario multipart inválido");
  }

  const file = formData.get(UPLOAD_FIELD);
  if (!isFile(file)) {
    return reject(`Debes enviar un archivo en el campo "${UPLOAD_FIELD}"`);
  }

  if (file.size === 0) {
    return reject("El archivo está vacío");
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return reject("El archivo supera el máximo de 15 MB");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const result = await processImageUpload({
    buffer,
    mimetype: file.type,
    idUser: authorization.user.id,
    idPet: parsedIdPet.data,
  });

  logger.log(
    `[http] upload response status=${result.status} invocationId=${context.invocationId} durationMs=${Date.now() - startedAt}`,
  );

  if (!result.ok) {
    return { status: result.status, jsonBody: { error: result.error } };
  }

  return { status: result.status, jsonBody: result.body };
};
