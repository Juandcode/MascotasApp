import { z } from "zod";
import type { PetLost, PetLostWithUser, User } from "../../db/models.ts";
import { prisma, type Db } from "../../infrastructure/prisma.ts";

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

export type { PetLostWithUser };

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
  owner: Pick<User, "id">,
  db: Db = prisma,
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

  const pet = await db.orm.public.PetLost.include("user").create({
    name,
    description,
    contact: contact ?? null,
    color: color ?? null,
    race: race ?? null,
    state: status,
    user: (user) => user.connect({ id: owner.id }),
  });

  return { ok: true, pet };
}

/** Longitud máxima de `race` y `color` (columnas `text` libres). */
const APPEARANCE_MAX_LENGTH = 100;

/**
 * Un texto opcional del formulario: se recorta, una cadena vacía limpia el
 * valor (`null`) y `undefined` significa "no lo cambies".
 */
const appearanceText = z
  .string()
  .trim()
  .max(APPEARANCE_MAX_LENGTH)
  .nullable()
  .optional()
  .transform((value) => (value === "" ? null : value));

/**
 * Validación de `PATCH /api/pets/:idPet`: solo raza y color. Se exige al menos
 * uno de los dos campos para no aceptar un `PATCH` vacío.
 */
export const UpdatePetAppearanceSchema = z
  .object({
    race: appearanceText,
    color: appearanceText,
  })
  .refine((data) => data.race !== undefined || data.color !== undefined, {
    message: "Debes enviar al menos uno de los campos: race o color",
  });

export type UpdatePetAppearanceResult =
  | { ok: true; pet: PetLost }
  | {
    ok: false;
    status: 400;
    error: string;
    fieldErrors?: Record<string, string[] | undefined>;
  }
  | { ok: false; status: 403 | 404; error: string; fieldErrors?: undefined };

/**
 * Actualiza únicamente `race` y `color` de una mascota.
 *
 * - 404 si la mascota no existe.
 * - 403 si existe pero pertenece a otro usuario.
 * - Solo se escribe el campo enviado; `null` (o `""`) limpia el valor.
 */
export async function updatePetAppearance(
  petId: string,
  input: unknown,
  owner: Pick<User, "id">,
  db: Db = prisma,
): Promise<UpdatePetAppearanceResult> {
  const parsed = UpdatePetAppearanceSchema.safeParse(input ?? {});

  if (!parsed.success) {
    const fieldErrors = z.flattenError(parsed.error).fieldErrors;
    const hasFieldErrors = Object.keys(fieldErrors).length > 0;

    return {
      ok: false,
      status: 400,
      error: hasFieldErrors
        ? "Error de validación en los datos enviados"
        : (parsed.error.issues[0]?.message ?? "Error de validación en los datos enviados"),
      ...(hasFieldErrors ? { fieldErrors } : {}),
    };
  }

  const current = await db.orm.public.PetLost.select("userId").first({ id: petId });

  if (!current) {
    return { ok: false, status: 404, error: "La mascota no existe" };
  }

  if (current.userId !== owner.id) {
    return { ok: false, status: 403, error: "La mascota no pertenece al usuario" };
  }

  const data: { race?: string | null; color?: string | null } = {};
  if (parsed.data.race !== undefined) {
    data.race = parsed.data.race;
  }
  if (parsed.data.color !== undefined) {
    data.color = parsed.data.color;
  }

  const pet = await db.orm.public.PetLost.where({ id: petId }).update({ color: data.color, race: data.race, statusCreation: "FINISH" });

  if (!pet) {
    // La mascota se borró entre la lectura y la escritura.
    return { ok: false, status: 404, error: "La mascota no existe" };
  }

  return { ok: true, pet };
}
