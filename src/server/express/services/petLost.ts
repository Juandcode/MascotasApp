import { z } from "zod";
import type { PetLost, PrismaClient, User } from "../../../generated/prisma/client.ts";
import { prisma } from "../../infrastructure/prisma.ts";

/**
 * Validación compartida entre la mutación `createLostPet` y el endpoint
 * `POST /api/pets/lost` (mascota + fotos en una sola petición).
 */
export const CreateLostPetSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().trim().min(1),
  contact: z.string().trim().nullable().optional(),
  color: z.string().trim().nullable().optional(),
  race: z.string().trim().nullable().optional(),
  status: z.enum(["LOST", "FOUND"]).default("LOST"),
});

export type PetLostWithUser = PetLost & { user: User };

/**
 * Normaliza los campos de un formulario multipart: los textos vacíos quedan en
 * `undefined` (y se guardan como `null`) y `status` usa `LOST` por defecto.
 * `createPetLost` vuelve a validar todo con zod.
 */
export function normalizePetFields(fields: Record<string, unknown>): unknown {
  const read = (value: unknown): string | undefined => {
    if (typeof value !== "string") {
      return undefined;
    }

    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  };

  return {
    name: fields.name,
    description: fields.description,
    contact: read(fields.contact),
    color: read(fields.color),
    race: read(fields.race),
    status: read(fields.status),
  };
}

export type CreatePetLostResult =
  | { ok: true; pet: PetLostWithUser }
  | {
      ok: false;
      status: 400;
      error: string;
      fieldErrors: Record<string, string[] | undefined>;
    };

/**
 * Crea la mascota perdida y la asocia al usuario local del token (por email).
 * El dueño nunca viene del cliente.
 */
export async function createPetLost(
  input: unknown,
  owner: Pick<User, "email">,
  db: PrismaClient = prisma,
): Promise<CreatePetLostResult> {
  const parsed = CreateLostPetSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: "Error de validación en los datos enviados",
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };
  }

  const { name, description, contact, color, race, status } = parsed.data;

  const pet = await db.petLost.create({
    data: {
      name,
      description,
      contact: contact ?? null,
      color: color ?? null,
      race: race ?? null,
      state: status,
      user: { connect: { email: owner.email } },
    },
    include: { user: true },
  });

  return { ok: true, pet };
}
