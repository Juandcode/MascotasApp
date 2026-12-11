import { beforeEach, describe, expect, it, vi } from "vitest";

const { processImagesUpload, deleteImage } = vi.hoisted(() => {
  process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/test";
  return { processImagesUpload: vi.fn(), deleteImage: vi.fn() };
});

vi.mock("../src/server/express/uploads/imageUpload.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/server/express/uploads/imageUpload.ts")>();

  return { ...actual, processImagesUpload };
});

vi.mock("../src/server/infrastructure/tigris.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/infrastructure/tigris.ts")>();

  return { ...actual, deleteImage };
});

import { createLostPetWithPhotos } from "../src/server/express/lostPets/createLostPetWithPhotos.ts";
import { normalizePetFields } from "../src/server/express/services/petLost.ts";

const owner = {
  id: "8f1f0b18-6b33-4a1e-9b23-7a9f1a0f0f0f",
  email: "ana@example.com",
};

const pet = {
  id: "0f3b9a2e-4c1d-4f7a-9e2b-1a2b3c4d5e6f",
  name: "Michi",
  description: "Gato negro con collar rojo",
  contact: null,
  color: null,
  race: null,
  state: "LOST",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  userId: owner.id,
  user: { id: owner.id, name: "Ana", lastName: "Perez", email: owner.email },
};

const photo = {
  photoId: "3d9e4f56-7081-4c0b-9e2f-3a4b5c6d7e8f",
  filename: "2026-01-01_aaa.png",
  key: `uploads/${owner.id}/${pet.id}/2026-01-01_aaa.png`,
  url: "https://bucket/photo.png",
  size: 10,
  mimetype: "image/png",
};

const files = [{ buffer: Buffer.from("fake-image"), mimetype: "image/png" }];

function createDb() {
  return {
    petLost: {
      create: vi.fn().mockResolvedValue(pet),
      delete: vi.fn().mockResolvedValue(pet),
    },
    photoPetLost: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
}

type Db = ReturnType<typeof createDb>;

const formFields = {
  name: "Michi",
  description: "Gato negro con collar rojo",
};

beforeEach(() => {
  processImagesUpload.mockReset();
  deleteImage.mockReset();
  deleteImage.mockResolvedValue(undefined);
  processImagesUpload.mockResolvedValue({
    ok: true,
    status: 201,
    body: {
      photos: [photo],
      skipped: [],
      analysis: { tipo: "gato", fotosAnalizadas: 1 },
    },
  });
});

describe("createLostPetWithPhotos", () => {
  it("crea la mascota y sube sus fotos en una sola operación", async () => {
    const db = createDb();

    const result = await createLostPetWithPhotos({
      pet: normalizePetFields(formFields),
      files,
      user: owner,
      db: db as never,
    });

    expect(result).toEqual({
      ok: true,
      status: 201,
      body: {
        pet,
        photos: [photo],
        skipped: [],
        analysis: { tipo: "gato", fotosAnalizadas: 1 },
      },
    });
    expect(db.petLost.create).toHaveBeenCalledWith({
      data: {
        name: "Michi",
        description: "Gato negro con collar rojo",
        contact: null,
        color: null,
        race: null,
        state: "LOST",
        user: { connect: { email: owner.email } },
      },
      include: { user: true },
    });
    expect(processImagesUpload).toHaveBeenCalledWith({
      files,
      idUser: owner.id,
      idPet: pet.id,
    });
    expect(db.petLost.delete).not.toHaveBeenCalled();
  });

  it("hace rollback de la mascota y del storage cuando la subida falla", async () => {
    const db = createDb();
    db.photoPetLost.findMany.mockResolvedValue([
      { key: "uploads/a.png" },
      { key: "uploads/b.png" },
    ]);
    processImagesUpload.mockResolvedValue({
      ok: false,
      status: 422,
      error: "Ninguna de las fotos parece ser de esta mascota",
    });

    const result = await createLostPetWithPhotos({
      pet: normalizePetFields(formFields),
      files,
      user: owner,
      db: db as never,
    });

    expect(result).toEqual({
      ok: false,
      status: 422,
      error: "Ninguna de las fotos parece ser de esta mascota",
      rolledBack: true,
    });
    expect(db.photoPetLost.findMany).toHaveBeenCalledWith({
      where: { petId: pet.id },
      select: { key: true },
    });
    expect(db.petLost.delete).toHaveBeenCalledWith({ where: { id: pet.id } });
    expect(deleteImage).toHaveBeenCalledWith("uploads/a.png");
    expect(deleteImage).toHaveBeenCalledWith("uploads/b.png");
  });

  it("reporta rolledBack=false si el rollback falla", async () => {
    const db = createDb();
    db.petLost.delete.mockRejectedValue(new Error("db down"));
    processImagesUpload.mockResolvedValue({ ok: false, status: 500, error: "boom" });

    const result = await createLostPetWithPhotos({
      pet: normalizePetFields(formFields),
      files,
      user: owner,
      db: db as never,
    });

    expect(result).toEqual({ ok: false, status: 500, error: "boom", rolledBack: false });
  });

  it("no crea la mascota si no se envía ninguna imagen", async () => {
    const db = createDb();

    const result = await createLostPetWithPhotos({
      pet: normalizePetFields(formFields),
      files: [],
      user: owner,
      db: db as never,
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      error: "Debes enviar al menos una imagen de la mascota",
      rolledBack: false,
    });
    expect(db.petLost.create).not.toHaveBeenCalled();
    expect(processImagesUpload).not.toHaveBeenCalled();
  });

  it("no crea la mascota con datos inválidos y devuelve los errores por campo", async () => {
    const db = createDb();

    const result = await createLostPetWithPhotos({
      pet: normalizePetFields({ name: "Michi" }),
      files,
      user: owner,
      db: db as never,
    });

    expect(result).toMatchObject({
      ok: false,
      status: 400,
      rolledBack: false,
      fieldErrors: { description: expect.any(Array) },
    });
    expect(db.petLost.create).not.toHaveBeenCalled();
    expect(processImagesUpload).not.toHaveBeenCalled();
  });

  it("no conserva la mascota si el fallo ocurre después de crear la fila", async () => {
    const db = createDb() as Db;
    processImagesUpload.mockRejectedValue(new Error("unexpected"));

    const result = await createLostPetWithPhotos({
      pet: normalizePetFields(formFields),
      files,
      user: owner,
      db: db as never,
    });

    expect(result).toMatchObject({ ok: false, status: 500, rolledBack: true });
    expect(db.petLost.delete).toHaveBeenCalledWith({ where: { id: pet.id } });
  });
});
