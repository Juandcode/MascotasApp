import type { RequestHandler } from "express";
import {
  getRateLimiters,
  logRateLimitBlock,
  rateLimitHeaders,
  type RateLimiters,
} from "../security/rateLimit.ts";

type LimiterName = "graphql" | "upload";

/**
 * Middleware de límite de peticiones por IP. Se aplica antes de la
 * autenticación para que un cliente no pueda saturar la verificación de tokens.
 */
export function rateLimitMiddleware(name: LimiterName): RequestHandler {
  return (request, response, next) => {
    const limiters: RateLimiters = getRateLimiters();

    if (!limiters.config.enabled) {
      next();
      return;
    }

    const limiter = limiters[name];
    const result = limiter.check(request.ip ?? "unknown");

    for (const [header, value] of Object.entries(rateLimitHeaders(result))) {
      response.setHeader(header, value);
    }

    if (!result.allowed) {
      logRateLimitBlock(limiter.name, result);
      response.status(429).json({ error: "Demasiadas solicitudes. Intenta de nuevo más tarde." });
      return;
    }

    next();
  };
}
