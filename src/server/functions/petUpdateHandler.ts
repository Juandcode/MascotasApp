import type { HttpHandler } from "@azure/functions";
import { z } from "zod";
import { updatePetAppearance } from "../express/services/petLost.ts";
import { logger } from "../../helpers/logger.ts";
import { authorizeUpload, createRejecter } from "./uploadHandler.ts";

/**
 * Actualiza la raza y el color de una mascota y la marca como `FINISH`. Misma
 * lógica que `PATCH /api/pets/finishcreation/:idPet` en Express.
 *
 * Ruta: `PATCH /api/pets/finishcreation/{idPet}`, `application/json`.
 */
export const petUpdateHandler: HttpHandler = async (request, context) => {
  const startedAt = Date.now();
  logger.log(
    `[http] pets update method=${request.method} path=${request.url.split("?")[0]} invocationId=${context.invocationId}`,
  );

  const reject = createRejecter(context, startedAt);

  const authorization = await authorizeUpload(request, reject);
  if (!authorization.ok) {
    return authorization.response;
  }

  const parsedIdPet = z.uuid().safeParse(request.params.idPet);
  if (!parsedIdPet.success) {
    return reject("El id de mascota no es válido", 400, "invalid-id-pet");
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return reject("El Content-Type debe ser application/json", 400, "invalid-content-type");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return reject("El cuerpo de la petición debe ser JSON válido", 400, "invalid-json");
  }

  const result = await updatePetAppearance(parsedIdPet.data, body, authorization.user);

  logger.log(
    `[http] pets update response status=${result.ok ? 200 : result.status} invocationId=${context.invocationId} durationMs=${Date.now() - startedAt}`,
  );

  if (!result.ok) {
    return {
      status: result.status,
      jsonBody: {
        error: result.error,
        ...(result.fieldErrors ? { validationErrors: result.fieldErrors } : {}),
      },
    };
  }

  return { status: 200, jsonBody: { pet: result.pet } };
};
