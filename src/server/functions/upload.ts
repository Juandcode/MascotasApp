import { app } from "@azure/functions";
import { uploadHandler } from "./uploadHandler.ts";
import { uploadMultipleHandler } from "./uploadMultipleHandler.ts";
import { logger } from "../../helpers/logger.ts";

app.http("upload", {
  methods: ["POST"],
  authLevel: "function",
  route: "upload/{idPet}/single",
  handler: uploadHandler,
});

app.http("uploadMultiple", {
  methods: ["POST"],
  authLevel: "function",
  route: "upload/{idPet}/multiple",
  handler: uploadMultipleHandler,
});

logger.log("[functions] upload functions registered");
