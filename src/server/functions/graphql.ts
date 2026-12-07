import { app, type HttpHandler } from "@azure/functions";
import { graphqlHandler } from "./handler.ts";
import { guardRequest } from "./requestGuard.ts";
import { logger } from "../../helpers/logger.ts";

const handler: HttpHandler = async (request, context) => {
  const startedAt = Date.now();
  logger.log(
    `[http] graphql method=${request.method} path=${request.url.split("?")[0]} invocationId=${context.invocationId}`,
  );

  try {
    const guard = await guardRequest(request, { limiter: "graphql", requireAuth: false });

    if (!guard.ok) {
      logger.log(
        `[http] graphql rejected status=${guard.response.status ?? 401} invocationId=${context.invocationId} durationMs=${Date.now() - startedAt}`,
      );
      return guard.response;
    }

    const response = await graphqlHandler(request, context);

    logger.log(
      `[http] graphql response status=${response.status ?? 200} invocationId=${context.invocationId} durationMs=${Date.now() - startedAt}`,
    );

    return response;
  } catch (error) {
    logger.error(
      `[http] graphql failure invocationId=${context.invocationId} durationMs=${Date.now() - startedAt}`,
      error,
    );
    throw error;
  }
};

app.http("graphql", {
  methods: ["GET", "POST"],
  authLevel: "function",
  route: "graphql",
  handler,
});

logger.log("[functions] graphql function registered");
