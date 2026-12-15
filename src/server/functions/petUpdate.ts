import { app } from "@azure/functions";
import { petUpdateHandler } from "./petUpdateHandler.ts";
import { logger } from "../../helpers/logger.ts";

app.http("updatePetAppearance", {
  methods: ["PATCH"],
  authLevel: "function",
  route: "pets/finishcreation/{idPet}",
  handler: petUpdateHandler,
});

logger.log("[functions] pet appearance function registered");
