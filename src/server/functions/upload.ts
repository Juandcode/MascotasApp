import { app } from "@azure/functions";
import { uploadHandler } from "./uploadHandler.ts";
import { logger } from "../../helpers/logger.ts";

app.http("upload", {
  methods: ["POST"],
  authLevel: "function",
  route: "upload/{idUser}/{idPet}",
  handler: uploadHandler,
});

logger.log("[functions] upload function registered");
