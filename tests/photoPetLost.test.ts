import { describe, expect, it, vi } from "vitest";
import { createPhotoLostPet } from "../src/server/express/services/photoPetLost.ts";
import { callsTo, fakeCollection, mockOf } from "./helpers/fakeDb.ts";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://user:pass@localhost:5432/test";
});

const USER_ID = "8f1f0b18-6b33-4a1e-9b23-7a9f1a0f0f0f";
const OTHER_USER_ID = "2c8d3e45-6f70-4b9a-8d1e-2f3a4b5c6d7e";
const PET_ID = "1b7c2d34-5e6f-4a8b-9c0d-1e2f3a4b5c6d";
const PHOTO = {
  id: "3d9e4f56-7081-4c0b-9e2f-3a4b5c6d7e8f",
  petId: PET_ID,
  key: "uploads/key.png",
  url: "https://bucket/uploads/key.png",
};

function createDb(pet: { userId: string } | null = { userId: USER_ID }) {
  const petLost = fakeCollection({
    first: vi.fn().mockResolvedValue(pet),
  });
  const photoPetLost = fakeCollection({
    create: vi.fn().mockResolvedValue(PHOTO),
  });
  const transaction = vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
    fn({ orm: { public: { PhotoPetLost: photoPetLost } } }),
  );

  const db = {
    orm: { public: { PetLost: petLost, PhotoPetLost: photoPetLost } },
    transaction,
  };

  return { petLost, photoPetLost, db };
}

const input = { key: PHOTO.key, url: PHOTO.url, petId: PET_ID };

describe("createPhotoLostPet", () => {
  it("crea la foto cuando la mascota pertenece al usuario", async () => {
    const { petLost, photoPetLost, db } = createDb();

    const result = await createPhotoLostPet({ ...input, idUser: USER_ID }, db as never);

    expect(result).toEqual({ ok: true, photo: PHOTO });
    expect(callsTo(petLost, "select").map((call) => call.args)).toEqual([["userId"]]);
    expect(mockOf(petLost, "first")).toHaveBeenCalledWith({ id: PET_ID });
    expect(callsTo(photoPetLost, "include").map((call) => call.args)).toEqual([["petLost"]]);
    expect(mockOf(photoPetLost, "create").mock.calls[0]).toEqual([input]);
  });

  it("no verifica el dueño cuando no se pasa idUser", async () => {
    const { petLost, photoPetLost, db } = createDb();

    const result = await createPhotoLostPet(input, db as never);

    expect(result).toEqual({ ok: true, photo: PHOTO });
    expect(mockOf(petLost, "first")).not.toHaveBeenCalled();
    expect(mockOf(photoPetLost, "create").mock.calls[0]).toEqual([input]);
  });

  it("rechaza una mascota inexistente", async () => {
    const { photoPetLost, db } = createDb(null);

    const result = await createPhotoLostPet({ ...input, idUser: USER_ID }, db as never);

    expect(result).toMatchObject({ ok: false, status: 404 });
    expect(mockOf(photoPetLost, "create")).not.toHaveBeenCalled();
  });

  it("rechaza una mascota de otro usuario", async () => {
    const { photoPetLost, db } = createDb({ userId: OTHER_USER_ID });

    const result = await createPhotoLostPet({ ...input, idUser: USER_ID }, db as never);

    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(mockOf(photoPetLost, "create")).not.toHaveBeenCalled();
  });

  it("rechaza datos inválidos sin tocar la base de datos", async () => {
    const { petLost, photoPetLost, db } = createDb();

    const result = await createPhotoLostPet({ ...input, petId: "1", idUser: USER_ID }, db as never);

    expect(result).toMatchObject({ ok: false, status: 400 });
    if (!result.ok) {
      expect(result.fieldErrors?.petId).toBeDefined();
    }
    expect(mockOf(petLost, "first")).not.toHaveBeenCalled();
    expect(mockOf(photoPetLost, "create")).not.toHaveBeenCalled();
  });
});
