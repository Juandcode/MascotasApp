import { z } from "zod";
import type { PetLost, PhotoPetLost, PrismaClient } from "../../../generated/prisma/client.ts";
import { prisma } from "../../infrastructure/prisma.ts";

export const CreatePhotoLostPetSchema = z.object({
  key: z.string().min(1),
  url: z.string().min(1),
  petId: z.uuid(),
});

export type CreatePhotoLostPetInput = z.infer<typeof CreatePhotoLostPetSchema> & {
  idUser?: string;
  embedding?: number[];
};

export type PhotoPetLostWithPet = PhotoPetLost & { petLost: PetLost };

export type CreatePhotoLostPetResult =
  | { ok: true; photo: PhotoPetLostWithPet }
  | {
    ok: false;
    status: 400 | 404;
    error: string;
    fieldErrors?: Record<string, string[] | undefined>;
  };

export async function createPhotoLostPet(
  input: CreatePhotoLostPetInput,
  db: PrismaClient = prisma,
): Promise<CreatePhotoLostPetResult> {
  const parsed = CreatePhotoLostPetSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: "Error de validación en los datos enviados",
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    };
  }

  if (input.idUser) {
    const pet = await db.petLost.findUnique({
      where: { id: parsed.data.petId },
      select: { userId: true },
    });

    if (!pet) {
      return { ok: false, status: 404, error: "La mascota no existe" };
    }

    if (pet.userId !== input.idUser) {
      return { ok: false, status: 400, error: "La mascota no pertenece al usuario" };
    }
  }

  // const photo = await db.photoPetLost.create({
  //   data: parsed.data,
  //   include: { petLost: true },
  // });

  const photo = await db.$transaction(async (tx) => {
    const created = await tx.photoPetLost.create({
      data: parsed.data,
      include: { petLost: true },
    });

    if (input.embedding) {
      const vector = `[${input.embedding.join(",")}]`;
      await tx.$executeRaw`
      UPDATE "photopet_lost"
      SET "embedding" = ${vector}::vector
      WHERE "id" = ${created.id}
    `;
    }

    return created;
  });

  return { ok: true, photo };
}

/**
 * Parecido (coseno, de -1 a 1) entre un embedding y la foto MÁS PARECIDA que la mascota
 * ya tiene guardada. Devuelve null si la mascota todavía no tiene fotos con embedding.
 * `excludePhotoId`: ignora esa foto (sirve al REEMPLAZAR una foto: no se compara consigo misma).
 */
export async function maxSimilarityWithPetPhotos(
  petId: string,
  embedding: number[],
  options: { excludePhotoId?: string; db?: PrismaClient } = {},
): Promise<number | null> {
  const db = options.db ?? prisma;
  const vector = `[${embedding.join(",")}]`;

  const rows = options.excludePhotoId
    ? await db.$queryRaw<{ similarity: number }[]>`
        SELECT (1 - ("embedding" <=> ${vector}::vector))::float AS similarity
        FROM "photopet_lost"
        WHERE "pet_id" = ${petId}
          AND "embedding" IS NOT NULL
          AND "id" <> ${options.excludePhotoId}
        ORDER BY "embedding" <=> ${vector}::vector
        LIMIT 1
      `
    : await db.$queryRaw<{ similarity: number }[]>`
        SELECT (1 - ("embedding" <=> ${vector}::vector))::float AS similarity
        FROM "photopet_lost"
        WHERE "pet_id" = ${petId}
          AND "embedding" IS NOT NULL
        ORDER BY "embedding" <=> ${vector}::vector
        LIMIT 1
      `;

  return rows.length > 0 ? rows[0].similarity : null;
}

// ---------------------------------------------------------------------
// Reemplazar / eliminar una foto ya guardada
// ---------------------------------------------------------------------
export type PhotoLookupResult =
  | { ok: true; photo: { id: string; key: string } }
  | { ok: false; status: 404; error: string };

// La foto debe existir, ser de esa mascota y la mascota debe ser de ese usuario
export async function findPhotoOfUserPet(
  input: { photoId: string; petId: string; idUser: string },
  db: PrismaClient = prisma,
): Promise<PhotoLookupResult> {
  const photo = await db.photoPetLost.findFirst({
    where: { id: input.photoId, petId: input.petId, petLost: { userId: input.idUser } },
    select: { id: true, key: true },
  });

  if (!photo) {
    return { ok: false, status: 404, error: "La foto no existe o no pertenece a esta mascota" };
  }
  return { ok: true, photo };
}

// Cambia el archivo de una foto: actualiza key, url y TAMBIÉN el embedding (si no, quedaría el de la foto vieja)
export async function replacePhotoLostPet(
  input: { photoId: string; key: string; url: string; embedding: number[] },
  db: PrismaClient = prisma,
): Promise<PhotoPetLost> {
  return db.$transaction(async (tx) => {
    const updated = await tx.photoPetLost.update({
      where: { id: input.photoId },
      data: { key: input.key, url: input.url },
    });

    const vector = `[${input.embedding.join(",")}]`;
    await tx.$executeRaw`
      UPDATE "photopet_lost"
      SET "embedding" = ${vector}::vector
      WHERE "id" = ${input.photoId}
    `;

    return updated;
  });
}

// Borra la fila y devuelve la key del archivo, para que quien llama lo borre del storage
export async function deletePhotoLostPet(
  input: { photoId: string; petId: string; idUser: string },
  db: PrismaClient = prisma,
): Promise<{ ok: true; key: string } | { ok: false; status: 404; error: string }> {
  const found = await findPhotoOfUserPet(input, db);
  if (!found.ok) return found;

  await db.photoPetLost.delete({ where: { id: input.photoId } });
  return { ok: true, key: found.photo.key };
}