import type { User } from "../../db/models.ts";
import type { Db } from "../../infrastructure/prisma.ts";
import type { ClerkProfile } from "../../auth/clerkProfile.ts";
import { prismaRepository } from "../repositories/prismaRepository.ts";

function displayName(profile: ClerkProfile): string {
  if (profile.firstName) {
    return profile.firstName;
  }

  const localPart = profile.email.split("@")[0];
  return localPart || profile.email;
}

/**
 * Devuelve la fila local `user` correspondiente al perfil de Clerk y la
 * crea si todavía no existe. Normaliza el email a minúsculas y resuelve el
 * nombre cuando Clerk no lo informa; el acceso a Prisma vive en
 * `prismaRepository`.
 */
export async function findOrCreateUserFromProfile(profile: ClerkProfile, db: Db): Promise<User> {
  const email = profile.email.trim().toLowerCase();
  const name = displayName(profile);
  const lastName = profile.lastName.trim();

  return prismaRepository(db).findOrCreateUserByEmail({ email, name, lastName });
}
