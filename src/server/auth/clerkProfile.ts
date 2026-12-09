import { createClerkClient } from "@clerk/backend";
import { logger } from "../../helpers/logger.ts";
import type { AuthUser } from "./clerk.ts";

/**
 * Datos de identidad que necesitamos replicar en la tabla local `user`.
 * Se obtienen del token ya verificado o, si el token no los incluye, de la
 * Backend API de Clerk.
 */
export type ClerkProfile = {
  /** Claim `sub`: el id de Clerk (`user_...`), no el UUID local. */
  clerkUserId: string;
  email: string;
  /** Puede venir vacío: algunos proveedores sociales no lo informan. */
  firstName: string;
  lastName: string;
};

export type ClerkProfileFailureReason = "missing_email" | "not_configured" | "clerk_unavailable";

const PUBLIC_MESSAGES: Record<ClerkProfileFailureReason, string> = {
  missing_email: "La cuenta no tiene un correo electrónico verificado",
  not_configured: "La autenticación no está configurada en el servidor",
  clerk_unavailable: "No se pudo obtener el perfil del usuario desde Clerk",
};

export class ClerkProfileError extends Error {
  readonly reason: ClerkProfileFailureReason;

  constructor(reason: ClerkProfileFailureReason, options?: { cause?: unknown }) {
    super(PUBLIC_MESSAGES[reason], options);
    this.name = "ClerkProfileError";
    this.reason = reason;
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function claimString(claims: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = claims[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim();
    }
  }

  return null;
}

function namesFromClaims(claims: Record<string, unknown>): { firstName: string; lastName: string } {
  const firstName = claimString(claims, "first_name", "firstName");
  const lastName = claimString(claims, "last_name", "lastName");

  if (firstName) {
    return { firstName, lastName: lastName ?? "" };
  }

  // Plantillas de token que solo exponen el nombre completo.
  const fullName = claimString(claims, "full_name", "name");
  if (fullName) {
    const [first, ...rest] = fullName.split(/\s+/);
    return { firstName: first, lastName: rest.join(" ") };
  }

  return { firstName: "", lastName: lastName ?? "" };
}

/**
 * Lee el perfil desde los claims ya verificados del token. Devuelve `null`
 * cuando los claims no alcanzan para llenar la fila local, que es el caso por
 * defecto en Clerk: el session token solo incluye `sub`, `sid`, `azp`, `exp`,
 * `iat`, `nbf` e `iss` salvo que se personalice en el dashboard.
 *
 * Se exige email válido y algún nombre; si solo viene el email, es preferible
 * consultar la Backend API antes que guardar un nombre derivado del correo.
 */
export function profileFromClaims(auth: AuthUser): ClerkProfile | null {
  const email = claimString(auth.claims, "email", "email_address");

  if (!email || !EMAIL_PATTERN.test(email)) {
    return null;
  }

  const names = namesFromClaims(auth.claims);

  if (!names.firstName) {
    return null;
  }

  return { clerkUserId: auth.userId, email, ...names };
}

/**
 * Consulta la Backend API de Clerk. Es la fuente autoritativa cuando el token
 * no lleva los datos; requiere `CLERK_SECRET_KEY` y una llamada de red.
 */
export async function fetchProfileFromClerk(clerkUserId: string): Promise<ClerkProfile> {
  const secretKey = process.env.CLERK_SECRET_KEY?.trim();

  if (!secretKey) {
    throw new ClerkProfileError("not_configured");
  }

  try {
    const user = await createClerkClient({ secretKey }).users.getUser(clerkUserId);
    const primary =
      user.emailAddresses.find((address) => address.id === user.primaryEmailAddressId) ??
      user.emailAddresses[0];
    const email = primary?.emailAddress?.trim() ?? "";

    if (!EMAIL_PATTERN.test(email)) {
      throw new ClerkProfileError("missing_email");
    }

    return {
      clerkUserId,
      email,
      firstName: user.firstName?.trim() ?? "",
      lastName: user.lastName?.trim() ?? "",
    };
  } catch (error) {
    if (error instanceof ClerkProfileError) {
      throw error;
    }

    logger.debug("[auth] no se pudo leer el perfil desde Clerk");
    throw new ClerkProfileError("clerk_unavailable", { cause: error });
  }
}

/**
 * Punto de entrada único: identidad verificada -> perfil con email y nombre.
 * Prefiere los claims (sin red) y cae a la Backend API cuando faltan.
 */
export async function resolveClerkProfile(auth: AuthUser): Promise<ClerkProfile> {
  return profileFromClaims(auth) ?? fetchProfileFromClerk(auth.userId);
}
