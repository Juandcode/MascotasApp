import type { ApolloServerPlugin } from "@apollo/server";
import type { MyContext } from "../context.ts";
import { logger } from "../../helpers/logger.ts";

export const graphqlLoggingPlugin: ApolloServerPlugin<MyContext> = {
  async requestDidStart(requestContext) {
    const startedAt = Date.now();
    const operationName = requestContext.request.operationName ?? "anonymous";
    const authenticated = Boolean(requestContext.contextValue.auth);

    logger.log(`[graphql] request operation=${operationName} authenticated=${authenticated}`);

    return {
      async didEncounterErrors(errorContext) {
        const codes = errorContext.errors.map((error) => error.extensions?.code ?? "UNKNOWN");
        logger.error(
          `[graphql] errors operation=${operationName} count=${codes.length} codes=${codes.join(",")}`,
        );
      },
      async willSendResponse(responseContext) {
        logger.log(
          `[graphql] response operation=${operationName} durationMs=${Date.now() - startedAt} errors=${responseContext.errors?.length ?? 0}`,
        );
      },
    };
  },
};
