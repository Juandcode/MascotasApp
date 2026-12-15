import { describe, expect, it, vi } from "vitest";
import { updatePetAppearance } from "../src/server/express/services/petLost.ts";
import { callsTo, fakeCollection, mockOf } from "./helpers/fakeDb.ts";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://user:pass@localhost:5432/test";
});

const USER_ID = "8f1f0b18-6b33-4a1e-9b23-7a9f1a0f0f0f";
const OTHER_USER_ID = "2c8d3e45-6f70-4b9a-8d1e-2f3a4b5c6d7e";
const PET_ID = "1b7c2d34-5e6f-4a8b-9c0d-1e2f3a4b5c6d";
const UPDATED = { id: PET_ID, userId: USER_ID, race: "Labrador retriever", color: "dorado" };

function createDb(
  pet: { userId: string } | null = { userId: USER_ID },
  updated: unknown = UPDATED,
) {
  const petLost = fakeCollection({
    first: vi.fn().mockResolvedValue(pet),
    update: vi.fn().mockResolvedValue(updated),
  });

  return { petLost, db: { orm: { public: { PetLost: petLost } } } };
}

const owner = { id: USER_ID };

describe("updatePetAppearance", () => {
  it("actualiza raza y color de una mascota del usuario", async () => {
    const { petLost, db } = createDb();

    const result = await updatePetAppearance(
      PET_ID,
      { race: "Labrador retriever", color: "dorado" },
      owner,
      db as never,
    );

    expect(result).toEqual({ ok: true, pet: UPDATED });
    expect(callsTo(petLost, "select").map((call) => call.args)).toEqual([["userId"]]);
    expect(mockOf(petLost, "first")).toHaveBeenCalledWith({ id: PET_ID });
    expect(mockOf(petLost, "update").mock.calls[0]).toEqual([
      { color: "dorado", race: "Labrador retriever", statusCreation: "FINISH" },
    ]);
  });

  it("marca la creación como FINISH aunque solo se envíe un campo", async () => {
    const { petLost, db } = createDb();

    await updatePetAppearance(PET_ID, { color: "negro" }, owner, db as never);

    expect(mockOf(petLost, "update").mock.calls[0]).toEqual([
      { color: "negro", race: undefined, statusCreation: "FINISH" },
    ]);
  });

  it("limpia el valor con null o con cadena vacía", async () => {
    const { petLost, db } = createDb();

    await updatePetAppearance(PET_ID, { race: null }, owner, db as never);
    await updatePetAppearance(PET_ID, { color: "   " }, owner, db as never);

    expect(mockOf(petLost, "update").mock.calls).toEqual([
      [{ color: undefined, race: null, statusCreation: "FINISH" }],
      [{ color: null, race: undefined, statusCreation: "FINISH" }],
    ]);
  });

  it("recorta los espacios del texto", async () => {
    const { petLost, db } = createDb();

    await updatePetAppearance(PET_ID, { race: "  Beagle  " }, owner, db as never);

    expect(mockOf(petLost, "update").mock.calls[0]).toEqual([
      { color: undefined, race: "Beagle", statusCreation: "FINISH" },
    ]);
  });

  it("responde 404 si la mascota no existe", async () => {
    const { petLost, db } = createDb(null);

    const result = await updatePetAppearance(PET_ID, { race: "Beagle" }, owner, db as never);

    expect(result).toMatchObject({ ok: false, status: 404, error: "La mascota no existe" });
    expect(mockOf(petLost, "update")).not.toHaveBeenCalled();
  });

  it("responde 403 si la mascota pertenece a otro usuario", async () => {
    const { petLost, db } = createDb({ userId: OTHER_USER_ID });

    const result = await updatePetAppearance(PET_ID, { race: "Beagle" }, owner, db as never);

    expect(result).toMatchObject({
      ok: false,
      status: 403,
      error: "La mascota no pertenece al usuario",
    });
    expect(mockOf(petLost, "update")).not.toHaveBeenCalled();
  });

  it("rechaza un cuerpo vacío sin tocar la base de datos", async () => {
    const { petLost, db } = createDb();

    const result = await updatePetAppearance(PET_ID, {}, owner, db as never);

    expect(result).toMatchObject({ ok: false, status: 400 });
    if (!result.ok) {
      expect(result.error).toContain("race o color");
    }
    expect(callsTo(petLost, "select")).toHaveLength(0);
  });

  it("rechaza tipos inválidos y devuelve los errores por campo", async () => {
    const { petLost, db } = createDb();

    const result = await updatePetAppearance(PET_ID, { race: 42 }, owner, db as never);

    expect(result).toMatchObject({ ok: false, status: 400 });
    if (!result.ok && result.status === 400) {
      expect(result.fieldErrors?.race).toBeDefined();
    }
    expect(callsTo(petLost, "select")).toHaveLength(0);
  });

  it("rechaza textos demasiado largos", async () => {
    const { db } = createDb();

    const result = await updatePetAppearance(PET_ID, { race: "a".repeat(101) }, owner, db as never);

    expect(result).toMatchObject({ ok: false, status: 400 });
  });

  it("responde 404 si la mascota se borra entre la lectura y la escritura", async () => {
    const { db } = createDb({ userId: USER_ID }, null);

    const result = await updatePetAppearance(PET_ID, { race: "Beagle" }, owner, db as never);

    expect(result).toMatchObject({ ok: false, status: 404 });
  });
});
