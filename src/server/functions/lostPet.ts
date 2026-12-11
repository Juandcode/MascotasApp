import { app } from "@azure/functions";
import { lostPetHandler } from "./lostPetHandler.ts";
import { logger } from "../../helpers/logger.ts";

app.http("createLostPet", {
  methods: ["POST"],
  authLevel: "function",
  route: "pets/lost",
  handler: lostPetHandler,
});

logger.log("[functions] lost pet function registered");
