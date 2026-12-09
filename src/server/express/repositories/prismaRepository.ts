import {
  Prisma,
  type PrismaClient,
  type User,
} from "../../../generated/prisma/client.ts";
import { prisma } from "../../infrastructure/prisma.ts";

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
 * Forma del `meta` de un `P2002`. Con el driver adapter (`@prisma/adapter-pg`)
 * Prisma no rellena `target`: el nombre de la constraint llega dentro de
 * `driverAdapterError.cause.constraint`.
 */
type UniqueConflictMeta = {
  target?: string | string[];
  driverAdapterError?: {
    cause?: {
      constraint?: {
        index?: string;
        fields?: string[];
      };
    };
  };
};

/**
 * Prisma compila `upsert` a `SELECT` + `INSERT` (no usa `ON CONFLICT` en
 * PostgreSQL), así que dos peticiones simultáneas con el mismo email hacen que
 * la perdedora choque contra el índice único `user_email_key`.
 */
function isUniqueEmailConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
    return false;
  }

  const meta = error.meta as UniqueConflictMeta | undefined;
  const constraint = meta?.driverAdapterError?.cause?.constraint;
  const target = constraint?.index ?? meta?.target;
  const fields = Array.isArray(target) ? target.join(",") : String(target ?? "");
  const columns = constraint?.fields?.join(",") ?? "";

  return `${fields},${columns}`.includes("email");
}

function prismaRepository(db: PrismaClient = prisma) {
  async function saveLostPetPhotos(photosLostPet: SavePhotosLostPet[]) {
    // const pet = await prisma.petLost.create({
    //   data: {
    //     name: "Sin nombre",
    //     contact: null,
    //     user: { create: { name: "Usuario" } },
    //   },
    // });

    //const pet = await prisma.petLost.findFirst({where: {id: photosLostPet.}})

    for (const f of photosLostPet) {
      await db.$executeRaw`
        INSERT INTO "photopet_lost" ("pet_id", "url", "embedding")
        VALUES (${f.petId}, ${f.url}, ${`[${f.embedding.join(",")}]`}::vector)
      `;
    }
  }

  /**
   * Devuelve el usuario local con ese email y solo lo crea si no existe
   * (índice único `user_email_key`). Si la cuenta ya existe no se toca ninguna
   * columna: `update: {}` hace que Prisma no emita ningún `UPDATE`, así que el
   * nombre y el apellido guardados se conservan aunque el token traiga otros.
   *
   * Incluye las mascotas porque `User.pets` es non-null en el SDL.
   *
   * Es seguro bajo concurrencia: el índice único impide filas duplicadas y, si
   * otra petición ganó la carrera, se devuelve la fila ya creada en lugar de
   * propagar el `P2002`.
   */
  async function findOrCreateUserByEmail(input: NewUserInput): Promise<User> {
    try {
      return await db.user.upsert({
        where: { email: input.email },
        create: input,
        update: {},
        include: { pets: true },
      });
    } catch (error) {
      if (!isUniqueEmailConflict(error)) {
        throw error;
      }

      // PostgreSQL bloquea el INSERT hasta que la transacción ganadora termina,
      // así que cuando llega el P2002 la fila ya está confirmada y visible.
      const existing = await db.user.findUnique({
        where: { email: input.email },
        include: { pets: true },
      });

      if (!existing) {
        throw error;
      }

      return existing;
    }
  }

  return { saveLostPetPhotos, findOrCreateUserByEmail };
}

export { prismaRepository };
