import { createServerApp } from "./src/server/app.ts";
import { loadServerConfig } from "./src/server/config.ts";
import { prisma } from "./src/server/infrastructure/prisma.ts";
import { getRateLimiters } from "./src/server/security/rateLimit.ts";
import { logger } from "./src/helpers/logger.ts";

const config = loadServerConfig();
const { httpServer, apolloServer } = await createServerApp();

await new Promise<void>((resolve) => {
  httpServer.listen({ port: config.port }, resolve);
});

logger.log(`[startup] GraphQL server ready at http://localhost:${config.port}/graphql`);
logger.log(
  `[startup] Upload endpoint ready at http://localhost:${config.port}/api/upload uploadsConfigured=${config.uploadsConfigured}`,
);
logger.log(`[startup] Clerk auth configured=${config.authConfigured}`);

const rateLimits = getRateLimiters().config;
logger.log(
  `[startup] Rate limits enabled=${rateLimits.enabled} graphql=${rateLimits.graphql.perSecond}/s,${rateLimits.graphql.perMinute}/min upload=${rateLimits.upload.perMinute}/min`,
);

if (!config.authConfigured) {
  logger.warn("[startup] CLERK_SECRET_KEY is not set: protected operations will return 401");
}

const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
  logger.log(`[server] shutting down signal=${signal}`);
  await apolloServer.stop();
  await prisma.$disconnect();
  process.exit(0);
};

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
