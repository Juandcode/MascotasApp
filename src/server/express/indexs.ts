import type { Server } from "node:http";
import cors, { type CorsOptions } from "cors";
import express, { Express, NextFunction, Request, Response } from "express";
import { expressMiddleware } from "@as-integrations/express5";
import type { ApolloServer } from "@apollo/server";
import { uploadRouter } from "./uploads/uploadRouter.ts";
import { lostPetRouter } from "./routes/lostPets/lostPetRouter.ts";
import { searchPetsRouter } from "./routes/searchPets/searchPetsRoute.ts";
import { petRouter } from "./routes/pets/petRouter.ts";
import { prisma } from "../infrastructure/prisma.ts";
import type { MyContext } from "../context.ts";
import { logger } from "../../helpers/logger.ts";
import { clerkAuthMiddleware } from "./authMiddleware.ts";
import { requireUserMiddleware } from "./requireUserMiddleware.ts";
import { rateLimitMiddleware } from "./rateLimitMiddleware.ts";

const corsOptions: CorsOptions = {
  maxAge: 86_400,
  exposedHeaders: [
    "Retry-After",
    "X-RateLimit-Limit",
    "X-RateLimit-Remaining",
    "X-RateLimit-Reset",
  ],
};

function resolveErrorStatus(error: unknown): number {
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number" &&
    error.status >= 400 &&
    error.status < 600
  ) {
    return error.status;
  }

  return 500;
}

export const createHttpServer = (
  apolloServer: ApolloServer<MyContext>,
  _httpServer: Server,
  app: Express,
) => {
  app.disable("x-powered-by");
  // Confía en el primer proxy (Azure/ingress) para resolver la IP real.
  app.set("trust proxy", 1);
  app.use(cors(corsOptions));
  app.use(express.json({ limit: "1mb" }));
  app.use((request, _response, next) => {
    logger.log(`[http] ${request.method} ${request.path}`);
    next();
  });
  app.get("/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });
  app.use(
    "/api/upload",
    rateLimitMiddleware("upload"),
    clerkAuthMiddleware,
    requireUserMiddleware,
    uploadRouter,
  );
  app.use("/api/pets/search", rateLimitMiddleware("upload"), searchPetsRouter);
  app.use(
    "/api/pets",
    rateLimitMiddleware("upload"),
    clerkAuthMiddleware,
    requireUserMiddleware,
    lostPetRouter,
    petRouter,
  );
  app.use(
    "/graphql",
    express.json({ limit: "1mb" }),
    rateLimitMiddleware("graphql"),
    clerkAuthMiddleware,
    expressMiddleware(apolloServer, {
      context: async ({ req }) => ({ db: prisma, auth: req.auth ?? null }),
    }),
  );
  app.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    const status = resolveErrorStatus(error);

    if (status >= 500) {
      logger.error(`[http] unhandled error status=${status}`, error);
    } else {
      logger.log(`[http] request error status=${status}`);
    }

    if (response.headersSent) {
      next(error);
      return;
    }

    response
      .status(status)
      .json({ error: status >= 500 ? "Error interno del servidor" : "Solicitud inválida" });
  });
};
