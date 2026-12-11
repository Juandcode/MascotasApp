import { verifyToken } from "@clerk/backend";
import { TokenVerificationError, TokenVerificationErrorReason } from "@clerk/backend/errors";
import { logger } from "../../helpers/logger.ts";

/**
 * Identidad verificada a partir de un token de Clerk.
 * `userId` es el claim `sub` (p. ej. `user_2abc...`), NO el UUID local de la tabla `user`.
 */
export type AuthUser = {
  userId: string;
  sessionId: string | null;
  /** Claims verificados. No se deben registrar ni exponer al cliente. */
  claims: Record<string, unknown>;
};

export type AuthFailureReason =
  | "missing"
  | "invalid"
  | "expired"
  | "not_configured"
  | "verification_failed";

const PUBLIC_MESSAGES: Record<AuthFailureReason, string> = {
  missing: "Debes iniciar sesión para realizar esta acción",
  invalid: "El token de autenticación no es válido",
  expired: "Tu sesión expiró, vuelve a iniciar sesión",
  not_configured: "La autenticación no está configurada en el servidor",
  verification_failed: "No se pudo verificar el token de autenticación",
};

export class AuthenticationError extends Error {
  readonly status = 401;
  readonly reason: AuthFailureReason;

  constructor(reason: AuthFailureReason, options?: { cause?: unknown }) {
    super(PUBLIC_MESSAGES[reason], options);
    this.name = "AuthenticationError";
    this.reason = reason;
  }
}

export function isClerkConfigured(): boolean {
  return Boolean(process.env.CLERK_SECRET_KEY?.trim());
}

/**
 * Extrae el token de un header `Authorization: Bearer <token>`.
 * Devuelve `null` si el header no existe y lanza si existe pero es inválido.
 */
export function extractBearerToken(header: string | null | undefined): string | null {
  if (header === null || header === undefined) {
    return null;
  }

  const trimmed = header.trim();
  if (trimmed === "") {
    return null;
  }

  const match = /^Bearer\s+(\S+)$/i.exec(trimmed);
  if (!match?.[1]) {
    throw new AuthenticationError("invalid");
  }

  return match[1];
}

function authorizedParties(): string[] | undefined {
  const raw = process.env.CLERK_AUTHORIZED_PARTIES?.trim();
  if (!raw) {
    return undefined;
  }

  const parties = raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  return parties.length > 0 ? parties : undefined;
}

function isExpiredTokenError(error: unknown): boolean {
  return (
    error instanceof TokenVerificationError &&
    error.reason === TokenVerificationErrorReason.TokenExpired
  );
}

/**
 * Verifica un token de sesión de Clerk y devuelve la identidad.
 * Lanza `AuthenticationError` si el token es inválido, expiró o falta configuración.
 */
export async function verifyClerkToken(token: string): Promise<AuthUser> {
  const secretKey = process.env.CLERK_SECRET_KEY?.trim();

  if (!secretKey) {
    throw new AuthenticationError("not_configured");
  }

  try {
    const payload = await verifyToken(token, {
      secretKey,
      clockSkewInMs: 20000,
      ...(authorizedParties() ? { authorizedParties: authorizedParties() } : {}),
    });

    if (!payload.sub) {
      throw new AuthenticationError("invalid");
    }

    return {
      userId: payload.sub,
      sessionId: typeof payload.sid === "string" ? payload.sid : null,
      claims: payload as unknown as Record<string, unknown>,
    };
  } catch (error) {
    if (error instanceof AuthenticationError) {
      throw error;
    }

    const reason: AuthFailureReason = isExpiredTokenError(error) ? "expired" : "invalid";
    logger.debug(`[auth] token verification failed reason=${reason}`);

    throw new AuthenticationError(reason, { cause: error });
  }
}

/**
 * Resuelve la identidad desde el header `Authorization`.
 * - Sin header: devuelve `null` (petición anónima).
 * - Header inválido: lanza `AuthenticationError`.
 */
export async function resolveAuthFromHeader(
  header: string | null | undefined,
): Promise<AuthUser | null> {
  const token = extractBearerToken(header);

  if (!token) {
    return null;
  }

  return verifyClerkToken(token);
}

/**
 * Igual que `resolveAuthFromHeader`, pero un token inválido o expirado se trata
 * como petición anónima (`null`) en lugar de lanzar.
 *
 * La usan los endpoints públicos: GraphQL decide la autorización por operación
 * (`requireAuth` en cada resolver), así que un token viejo guardado por el
 * cliente no bloquea las consultas públicas.
 */
export async function resolveOptionalAuthFromHeader(
  header: string | null | undefined,
): Promise<AuthUser | null> {
  try {
    return await resolveAuthFromHeader(header);
  } catch (error) {
    if (!(error instanceof AuthenticationError)) {
      throw error;
    }

    if (error.reason === "not_configured") {
      logger.error("[auth] CLERK_SECRET_KEY is not configured; requests continue anonymously");
    } else {
      logger.debug(`[auth] token rejected reason=${error.reason}; continuing anonymously`);
    }

    return null;
  }
}
