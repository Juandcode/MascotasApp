import { GraphQLError } from "graphql";
import type { User } from "../../generated/prisma/client.ts";
import { ClerkProfileError, resolveClerkProfile } from "../auth/clerkProfile.ts";
import { requireAuth } from "../auth/requireAuth.ts";
import type { MyContext } from "../context.ts";
import { findOrCreateUserFromProfile } from "../express/services/userAccount.ts";

function toGraphQLError(reason: ClerkProfileError["reason"], message: string): GraphQLError {
  switch (reason) {
    case "missing_email":
      return new GraphQLError(message, {
        extensions: { code: "ACCOUNT_INCOMPLETE", http: { status: 422 } },
      });
    case "not_configured":
      return new GraphQLError(message, {
        extensions: { code: "INTERNAL_SERVER_ERROR", http: { status: 500 } },
      });
    case "clerk_unavailable":
      return new GraphQLError(message, {
        extensions: { code: "BAD_GATEWAY", http: { status: 502 } },
      });
  }
}

/**
 * Resuelve el usuario local de la petición actual a partir del token de Clerk
 * ya verificado, creándolo por email si es la primera vez que aparece.
 *
 * Es el único punto donde un resolver debe traducir `context.auth` a una fila
 * de `user`: no se acepta un `userId` enviado por el cliente.
 */
export async function requireCurrentUser(context: MyContext): Promise<User> {
  const auth = requireAuth(context.auth);

  try {
    const profile = await resolveClerkProfile(auth);
    return await findOrCreateUserFromProfile(profile, context.db);
  } catch (error) {
    if (error instanceof ClerkProfileError) {
      throw toGraphQLError(error.reason, error.message);
    }

    throw error;
  }
}
