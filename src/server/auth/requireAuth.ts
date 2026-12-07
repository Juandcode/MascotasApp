import { GraphQLError } from "graphql";
import type { AuthUser } from "./clerk.ts";

/**
 * Exige una identidad autenticada dentro de un resolver.
 * Lanza un `GraphQLError` con código `UNAUTHENTICATED` (HTTP 401) si no la hay.
 */
export function requireAuth(auth: AuthUser | null | undefined): AuthUser {
  if (!auth) {
    throw new GraphQLError("Debes iniciar sesión para realizar esta acción", {
      extensions: {
        code: "UNAUTHENTICATED",
        http: { status: 401 },
      },
    });
  }

  return auth;
}
