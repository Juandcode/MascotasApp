import type { HttpRequest, HttpResponseInit } from "@azure/functions";
import {
  AuthenticationError,
  resolveAuthFromHeader,
  resolveOptionalAuthFromHeader,
  type AuthUser,
} from "../auth/clerk.ts";
import {
  getClientIpFromHeaders,
  getRateLimiters,
  logRateLimitBlock,
  rateLimitHeaders,
} from "../security/rateLimit.ts";

export type RequestGuardOptions = {
  limiter: "graphql" | "upload";
  requireAuth: boolean;
};

export type RequestGuardResult =
  | { ok: true; auth: AuthUser | null }
  | { ok: false; response: HttpResponseInit };

/**
 * Aplica el límite de peticiones por IP y verifica el token de Clerk.
 * En Azure Functions no hay middleware de Express, así que cada handler
 * invoca este guard antes de procesar la petición.
 */
export async function guardRequest(
  request: HttpRequest,
  options: RequestGuardOptions,
): Promise<RequestGuardResult> {
  const limiters = getRateLimiters();

  if (limiters.config.enabled) {
    const limiter = limiters[options.limiter];
    const decision = limiter.check(getClientIpFromHeaders(request.headers));

    if (!decision.allowed) {
      logRateLimitBlock(limiter.name, decision);
      return {
        ok: false,
        response: {
          status: 429,
          headers: rateLimitHeaders(decision),
          jsonBody: { error: "Demasiadas solicitudes. Intenta de nuevo más tarde." },
        },
      };
    }
  }

  try {
    const header = request.headers.get("authorization");
    // GraphQL es público: un token inválido se ignora y los resolvers deciden
    // con `requireAuth` (mismo criterio que el servidor Express).
    const auth = options.requireAuth
      ? await resolveAuthFromHeader(header)
      : await resolveOptionalAuthFromHeader(header);

    if (options.requireAuth && !auth) {
      throw new AuthenticationError("missing");
    }

    return { ok: true, auth };
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return {
        ok: false,
        response: { status: error.status, jsonBody: { error: error.message } },
      };
    }

    throw error;
  }
}
