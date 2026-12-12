import type { UserWithPets } from "../../db/models.ts";
import { prisma, type Db } from "../../infrastructure/prisma.ts";

interface SavePhotosLostPet {
  petId: string;
  url: string;
  embedding: number[];
}

export type NewUserInput = {
  email: string;
  name: string;
  lastName: string;
};

/**
 * Errores del driver SQL. Prisma 8 no usa códigos `P2002`: la violación de una
 * restricción única llega como `SqlQueryError` con `sqlState = "23505"` y el
 * nombre de la restricción en `constraint`.
 */
type SqlErrorLike = {
  sqlState?: string;
  constraint?: string;
  cause?: unknown;
};

/**
 * Devuelve `true` si el error (o alguno de sus `cause`) es una violación del
 * índice único `user_email_key`. La tabla `user` solo tiene ese índice único
 * además de la clave primaria, así que cualquier `23505` es del email.
 */
function isUniqueEmailConflict(error: unknown): boolean {
  let current: unknown = error;

  for (let depth = 0; current !== null && depth < 5; depth += 1) {
    if (typeof current !== "object") {
      return false;
    }

    const candidate = current as SqlErrorLike;

    if (candidate.sqlState === "23505") {
      const constraint = typeof candidate.constraint === "string" ? candidate.constraint : "";
      return constraint.length === 0 || constraint.includes("email");
    }

    current = candidate.cause;
  }

  return false;
}

function prismaRepository(db: Db = prisma) {
  async function saveLostPetPhotos(photosLostPet: SavePhotosLostPet[]) {
    for (const f of photosLostPet) {
      const vector = `[${f.embedding.join(",")}]`;

      await db.execute(
        db.raw.sql`
          INSERT INTO "photopet_lost" ("pet_id", "url", "embedding")
          VALUES (${f.petId}, ${f.url}, ${vector}::vector)
        `
          .affectedCount()
          .build(),
      );
    }
  }

  /**
   * Devuelve el usuario local con ese email y solo lo crea si no existe
   * (índice único `user_email_key`). Si la cuenta ya existe no se toca ninguna
   * columna, así que el nombre y el apellido guardados se conservan aunque el
   * token traiga otros.
   *
   * Incluye las mascotas porque `User.pets` es non-null en el SDL.
   *
   * Es seguro bajo concurrencia: si dos peticiones crean el email a la vez, la
   * perdedora recibe `23505` y devuelve la fila que ganó en lugar de propagar
   * el error.
   */
  async function findOrCreateUserByEmail(input: NewUserInput): Promise<UserWithPets> {
    const existing = await db.orm.public.User.include("pets")
      .where((user) => user.email.eq(input.email))
      .first();

    if (existing) {
      return existing;
    }

    try {
      return await db.orm.public.User.include("pets").create(input);
    } catch (error) {
      if (!isUniqueEmailConflict(error)) {
        throw error;
      }

      // PostgreSQL bloquea el INSERT hasta que la transacción ganadora termina,
      // así que cuando llega el error la fila ya está confirmada y visible.
      const winner = await db.orm.public.User.include("pets")
        .where((user) => user.email.eq(input.email))
        .first();

      if (!winner) {
        throw error;
      }

      return winner;
    }
  }

  return { saveLostPetPhotos, findOrCreateUserByEmail };
}

export { prismaRepository };
