import { z } from "zod";
import type { PhotoPetLost, PhotoPetLostWithPet } from "../../db/models.ts";
import { prisma, type Db, type DbExecutor } from "../../infrastructure/prisma.ts";

export const CreatePhotoLostPetSchema = z.object({
  key: z.string().min(1),
  url: z.string().min(1),
  petId: z.uuid(),
});

export type CreatePhotoLostPetInput = z.infer<typeof CreatePhotoLostPetSchema> & {
  idUser?: string;
  embedding?: number[];
};

export type { PhotoPetLostWithPet };

export type CreatePhotoLostPetResult =
  | { ok: true; photo: PhotoPetLostWithPet }
  | {
      ok: false;
      status: 400 | 404;
      error: string;
      fieldErrors?: Record<string, string[] | undefined>;
    };

/** Convierte un embedding en el literal que acepta la columna `vector`. */
function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}

export async function createPhotoLostPet(
  input: CreatePhotoLostPetInput,
  db: Db = prisma,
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
    const pet = await db.orm.public.PetLost.select("userId").first({ id: parsed.data.petId });

    if (!pet) {
      return { ok: false, status: 404, error: "La mascota no existe" };
    }

    if (pet.userId !== input.idUser) {
      return { ok: false, status: 400, error: "La mascota no pertenece al usuario" };
    }
  }

  const photo = await db.transaction(async (tx) => {
    const created = await tx.orm.public.PhotoPetLost.include("petLost").create(parsed.data);

    if (input.embedding) {
      const vector = toVectorLiteral(input.embedding);
      await tx.execute(
        tx.raw.sql`
          UPDATE "photopet_lost"
          SET "embedding" = ${vector}::vector
          WHERE "id" = ${created.id}
        `
          .affectedCount()
          .build(),
      );
    }

    return created;
  });

  return { ok: true, photo };
}

export type InsertPhotoLostPetInput = {
  key: string;
  url: string;
  petId: string;
  embedding?: number[];
};

/**
 * Inserta una fila `PhotoPetLost` y, si se pasa, su embedding. Usa el ejecutor
 * recibido (`db` o un `tx` de `db.transaction`), de modo que puede formar parte
 * de una transacción junto con la creación de la mascota.
 */
export async function insertPhotoLostPet(
  input: InsertPhotoLostPetInput,
  executor: DbExecutor,
): Promise<{ id: string }> {
  const created = await executor.orm.public.PhotoPetLost.create({
    key: input.key,
    url: input.url,
    petId: input.petId,
  });

  if (input.embedding) {
    const vector = toVectorLiteral(input.embedding);
    await executor.execute(
      executor.raw.sql`
        UPDATE "photopet_lost"
        SET "embedding" = ${vector}::vector
        WHERE "id" = ${created.id}
      `
        .affectedCount()
        .build(),
    );
  }

  return created;
}

/**
 * Parecido (coseno, de -1 a 1) entre un embedding y la foto MÁS PARECIDA que la mascota
 * ya tiene guardada. Devuelve null si la mascota todavía no tiene fotos con embedding.
 * `excludePhotoId`: ignora esa foto (sirve al REEMPLAZAR una foto: no se compara consigo misma).
 */
export async function maxSimilarityWithPetPhotos(
  petId: string,
  embedding: number[],
  options: { excludePhotoId?: string; db?: Db } = {},
): Promise<number | null> {
  const db = options.db ?? prisma;
  const vector = toVectorLiteral(embedding);

  const plan = options.excludePhotoId
    ? db.raw.sql`
        SELECT (1 - ("embedding" <=> ${vector}::vector))::float AS similarity
        FROM "photopet_lost"
        WHERE "pet_id" = ${petId}
          AND "embedding" IS NOT NULL
          AND "id" <> ${options.excludePhotoId}
        ORDER BY "embedding" <=> ${vector}::vector
        LIMIT 1
      `
        .returnsRow({ similarity: "pg/float8@1" })
        .build()
    : db.raw.sql`
        SELECT (1 - ("embedding" <=> ${vector}::vector))::float AS similarity
        FROM "photopet_lost"
        WHERE "pet_id" = ${petId}
          AND "embedding" IS NOT NULL
        ORDER BY "embedding" <=> ${vector}::vector
        LIMIT 1
      `
        .returnsRow({ similarity: "pg/float8@1" })
        .build();

  const rows = await db.query(plan);

  return rows.length > 0 ? rows[0].similarity : null;
}

// ---------------------------------------------------------------------
// Reemplazar / eliminar una foto ya guardada
// ---------------------------------------------------------------------
export type PhotoLookupResult =
  { ok: true; photo: { id: string; key: string } } | { ok: false; status: 404; error: string };

// La foto debe existir, ser de esa mascota y la mascota debe ser de ese usuario
export async function findPhotoOfUserPet(
  input: { photoId: string; petId: string; idUser: string },
  db: Db = prisma,
): Promise<PhotoLookupResult> {
  const photo = await db.orm.public.PhotoPetLost.select("id", "key")
    .where((photo) => photo.id.eq(input.photoId))
    .where((photo) => photo.petId.eq(input.petId))
    .where((photo) => photo.petLost.some((pet) => pet.userId.eq(input.idUser)))
    .first();

  if (!photo) {
    return { ok: false, status: 404, error: "La foto no existe o no pertenece a esta mascota" };
  }
  return { ok: true, photo };
}

// Cambia el archivo de una foto: actualiza key, url y TAMBIÉN el embedding (si no, quedaría el de la foto vieja)
export async function replacePhotoLostPet(
  input: { photoId: string; key: string; url: string; embedding: number[] },
  db: Db = prisma,
): Promise<PhotoPetLost> {
  return db.transaction(async (tx) => {
    const updated = await tx.orm.public.PhotoPetLost.where({ id: input.photoId }).update({
      key: input.key,
      url: input.url,
    });

    if (!updated) {
      throw new Error(`La foto ${input.photoId} ya no existe`);
    }

    const vector = toVectorLiteral(input.embedding);
    await tx.execute(
      tx.raw.sql`
        UPDATE "photopet_lost"
        SET "embedding" = ${vector}::vector
        WHERE "id" = ${input.photoId}
      `
        .affectedCount()
        .build(),
    );

    return updated;
  });
}

// Borra la fila y devuelve la key del archivo, para que quien llama lo borre del storage
export async function deletePhotoLostPet(
  input: { photoId: string; petId: string; idUser: string },
  db: Db = prisma,
): Promise<{ ok: true; key: string } | { ok: false; status: 404; error: string }> {
  const found = await findPhotoOfUserPet(input, db);
  if (!found.ok) return found;

  await db.orm.public.PhotoPetLost.where({ id: input.photoId }).delete();
  return { ok: true, key: found.photo.key };
}
