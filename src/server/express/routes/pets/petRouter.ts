import express, { type Request, type Response, type Router } from "express";
import { z } from "zod";
import { logger } from "../../../../helpers/logger.ts";
import { updatePetAppearance } from "../../services/petLost.ts";

/**
 * Actualiza la raza y el color de una mascota existente y marca su creación
 * como `FINISH`.
 *
 * Ruta: `PATCH /api/pets/finishcreation/:idPet` (`application/json`).
 * Cuerpo: `{ "race"?: string | null, "color"?: string | null }`; se exige al
 * menos uno de los dos. `null` o `""` limpia el valor.
 *
 * El dueño siempre es el usuario del token (lo deja `requireUserMiddleware`);
 * la respuesta es `{ pet }` con la fila actualizada.
 */
export const petRouter: Router = express.Router();

petRouter.patch("/finishcreation/:idPet", async (request: Request, response: Response) => {
  const startedAt = Date.now();
  const user = request.user;

  if (!user) {
    logger.log(
      `[pets] rejected status=401 durationMs=${Date.now() - startedAt} reason=missing-user`,
    );
    response.status(401).json({ error: "Debes iniciar sesión para realizar esta acción" });
    return;
  }

  const parsedIdPet = z.uuid().safeParse(request.params.idPet);

  if (!parsedIdPet.success) {
    logger.log(
      `[pets] rejected status=400 durationMs=${Date.now() - startedAt} reason=invalid-id-pet`,
    );
    response.status(400).json({ error: "El id de mascota no es válido" });
    return;
  }

  const result = await updatePetAppearance(parsedIdPet.data, request.body, user);

  logger.log(
    `[pets] update appearance status=${result.ok ? 200 : result.status} petId=${parsedIdPet.data} durationMs=${Date.now() - startedAt}`,
  );

  if (!result.ok) {
    response.status(result.status).json({
      error: result.error,
      ...(result.fieldErrors ? { validationErrors: result.fieldErrors } : {}),
    });
    return;
  }

  response.status(200).json({ pet: result.pet });
});
