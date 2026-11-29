//import type { PrismaClient } from "../../../generated/prisma/client.ts";
import { prisma } from "../../infrastructure/prisma.ts";

interface SavePhotosLostPet {
  petId: string;
  url: string;
  embedding: number[];
}

function prismaRepository() {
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
      await prisma.$executeRaw`
        INSERT INTO "photopet_lost" ("pet_id", "url", "embedding")
        VALUES (${f.petId}, ${f.url}, ${`[${f.embedding.join(",")}]`}::vector)
      `;
    }
  }

  return { saveLostPetPhotos };
}

export { prismaRepository };
