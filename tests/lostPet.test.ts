import { beforeEach, describe, expect, it, vi } from "vitest";

const { prepareImagesUpload, deleteImage } = vi.hoisted(() => {
  process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/test";
  return { prepareImagesUpload: vi.fn(), deleteImage: vi.fn() };
});

vi.mock("../src/server/express/uploads/imageUpload.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/server/express/uploads/imageUpload.ts")>();

  return { ...actual, prepareImagesUpload };
});

vi.mock("../src/server/infrastructure/tigris.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/infrastructure/tigris.ts")>();

  return { ...actual, deleteImage };
});

import { createLostPetWithPhotos } from "../src/server/express/routes/lostPets/createLostPetWithPhotos.ts";
import { normalizePetFields } from "../src/server/express/services/petLost.ts";
import { callsTo, fakeCollection, mockOf, wasCalled } from "./helpers/fakeDb.ts";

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
  latitude: 10.5,
  longitude: -66.9,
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

const preparedPhoto = {
  index: 0,
  filename: photo.filename,
  key: photo.key,
  url: photo.url,
  size: photo.size,
  mimetype: photo.mimetype,
  embedding: [0.1, 0.2, 0.3],
};

const files = [{ buffer: Buffer.from("fake-image"), mimetype: "image/png" }];

const analysis = {
  tipo: "gato",
  fotosAnalizadas: 1,
  raza: "Común europeo",
  razasProbables: [
    { raza: "Común europeo", confianza: 0.7 },
    { raza: "Siamés", confianza: 0.2 },
    { raza: "Persa", confianza: 0.1 },
  ],
  color: "negro",
};

const petAnalysis = {
  id: "5c7d8e9f-0a1b-4c2d-8e3f-4a5b6c7d8e9f",
  petId: pet.id,
  race1: "Común europeo",
  race2: "Siamés",
  race3: "Persa",
  color: "negro",
};

function createDb(options: { transactionError?: Error } = {}) {
  // Colecciones separadas para `db` y para `tx`: así se comprueba que todas las
  // escrituras pasan por la transacción y no por el cliente exterior.
  const outsidePetLost = fakeCollection();
  const outsidePhotoPetLost = fakeCollection();
  const outsideAnalysis = fakeCollection();

  const txPetLost = fakeCollection({
    create: vi.fn().mockResolvedValue(pet),
  });

  const txAnalysis = fakeCollection({
    create: vi.fn().mockImplementation(async (data: Record<string, unknown>) => ({
      ...petAnalysis,
      ...data,
    })),
  });

  const txPhotoPetLost = fakeCollection({
    create: vi.fn().mockImplementation(async (data: Record<string, unknown>) => ({
      id: photo.photoId,
      ...data,
    })),
  });

  const execute = vi.fn().mockResolvedValue({ affectedRows: 1 });
  const raw = {
    sql: vi.fn(() => ({
      affectedCount: () => ({ build: () => ({ kind: "raw-plan" }) }),
    })),
  };

  const tx = {
    orm: {
      public: {
        PetLost: txPetLost,
        PetLostAnalysis: txAnalysis,
        PhotoPetLost: txPhotoPetLost,
      },
    },
    execute,
    raw,
  };

  const transaction = vi.fn();
  if (options.transactionError) {
    transaction.mockRejectedValue(options.transactionError);
  } else {
    transaction.mockImplementation(async (fn: (executor: unknown) => Promise<unknown>) => fn(tx));
  }

  return {
    outsidePetLost,
    outsidePhotoPetLost,
    outsideAnalysis,
    txPetLost,
    txAnalysis,
    txPhotoPetLost,
    transaction,
    execute,
    raw,
    db: {
      orm: {
        public: {
          PetLost: outsidePetLost,
          PetLostAnalysis: outsideAnalysis,
          PhotoPetLost: outsidePhotoPetLost,
        },
      },
      transaction,
    },
  };
}

async function run(db: unknown) {
  return createLostPetWithPhotos({
    pet: normalizePetFields(formFields),
    files,
    user: owner,
    db: db as never,
  });
}

const formFields = {
  name: "Michi",
  description: "Gato negro con collar rojo",
  latitude: "10.5",
  longitude: "-66.9",
};

beforeEach(() => {
  prepareImagesUpload.mockReset();
  deleteImage.mockReset();
  deleteImage.mockResolvedValue(undefined);
  prepareImagesUpload.mockResolvedValue({
    ok: true,
    status: 201,
    body: {
      photos: [preparedPhoto],
      skipped: [],
      analysis,
    },
  });
});

describe("createLostPetWithPhotos", () => {
  it("crea la mascota y sus fotos dentro de una sola transacción", async () => {
    const {
      db,
      transaction,
      txPetLost,
      txAnalysis,
      txPhotoPetLost,
      execute,
      outsidePetLost,
      outsideAnalysis,
    } = createDb();

    const result = await run(db);

    expect(result).toEqual({
      ok: true,
      status: 201,
      body: {
        pet,
        photos: [photo],
        skipped: [],
        analysis,
      },
    });

    expect(prepareImagesUpload).toHaveBeenCalledWith({
      files,
      idUser: owner.id,
      idPet: expect.stringMatching(/^[0-9a-f-]{36}$/),
      checkExistingPhotos: false,
    });

    const petId = (prepareImagesUpload.mock.calls[0][0] as { idPet: string }).idPet;

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(wasCalled(outsidePetLost, "create")).toBe(false);

    expect(callsTo(txPetLost, "include").map((call) => call.args)).toEqual([["user"]]);
    const [createdInput] = mockOf(txPetLost, "create").mock.calls[0] as [Record<string, unknown>];
    expect(createdInput).toMatchObject({
      id: petId,
      name: "Michi",
      description: "Gato negro con collar rojo",
      contact: null,
      color: null,
      race: null,
      state: "LOST",
      latitude: 10.5,
      longitude: -66.9,
    });
    expect(typeof createdInput.user).toBe("function");

    // El análisis (3 razas + color) se guarda en la misma transacción.
    expect(wasCalled(outsideAnalysis, "create")).toBe(false);
    expect(mockOf(txAnalysis, "create").mock.calls).toEqual([
      [
        {
          petId,
          race1: "Común europeo",
          race2: "Siamés",
          race3: "Persa",
          color: "negro",
        },
      ],
    ]);

    expect(mockOf(txPhotoPetLost, "create").mock.calls).toEqual([
      [{ key: photo.key, url: photo.url, petId }],
    ]);
    // El embedding se escribe con SQL crudo dentro de la misma transacción.
    expect(execute).toHaveBeenCalledTimes(1);
    expect(deleteImage).not.toHaveBeenCalled();
  });

  it("guarda el análisis con nulos si faltan razas o color", async () => {
    const { db, txAnalysis } = createDb();
    prepareImagesUpload.mockResolvedValue({
      ok: true,
      status: 201,
      body: {
        photos: [preparedPhoto],
        skipped: [],
        analysis: {
          tipo: "perro",
          fotosAnalizadas: 1,
          razasProbables: [{ raza: "Beagle", confianza: 0.9 }],
        },
      },
    });

    const result = await run(db);

    expect(result.ok).toBe(true);
    const petId = (prepareImagesUpload.mock.calls[0][0] as { idPet: string }).idPet;
    expect(mockOf(txAnalysis, "create").mock.calls).toEqual([
      [{ petId, race1: "Beagle", race2: null, race3: null, color: null }],
    ]);
  });

  it("no escribe en la base de datos si falla la preparación o la subida", async () => {
    const { db, transaction } = createDb();
    prepareImagesUpload.mockResolvedValue({
      ok: false,
      status: 422,
      error: "Ninguna de las fotos parece ser de esta mascota",
    });

    const result = await run(db);

    expect(result).toEqual({
      ok: false,
      status: 422,
      error: "Ninguna de las fotos parece ser de esta mascota",
      rolledBack: false,
    });
    expect(transaction).not.toHaveBeenCalled();
    expect(deleteImage).not.toHaveBeenCalled();
  });

  it("propaga el error por foto cuando la preparación falla por otro animal", async () => {
    const { db, transaction } = createDb();
    prepareImagesUpload.mockResolvedValue({
      ok: false,
      status: 422,
      error: "Foto 2: No se detectó ningún animal",
    });

    const result = await run(db);

    expect(result).toEqual({
      ok: false,
      status: 422,
      error: "Foto 2: No se detectó ningún animal",
      rolledBack: false,
    });
    expect(transaction).not.toHaveBeenCalled();
    expect(deleteImage).not.toHaveBeenCalled();
  });

  it("revierte la transacción y borra los objetos si falla la base de datos", async () => {
    const { db, transaction } = createDb({ transactionError: new Error("db down") });

    const result = await run(db);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      ok: false,
      status: 500,
      error: "No se pudieron guardar la mascota y sus fotos",
      rolledBack: true,
    });
    expect(deleteImage).toHaveBeenCalledWith(photo.key);
  });

  it("reporta rolledBack=false si la limpieza de Tigris también falla", async () => {
    const { db } = createDb({ transactionError: new Error("db down") });
    deleteImage.mockRejectedValue(new Error("bucket down"));

    const result = await run(db);

    expect(result).toEqual({
      ok: false,
      status: 500,
      error: "No se pudieron guardar la mascota y sus fotos",
      rolledBack: false,
    });
  });

  it("no procesa ni sube imágenes cuando la mascota es inválida", async () => {
    const { db, transaction } = createDb();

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
    expect(prepareImagesUpload).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("no procesa imágenes si no se envía ninguna", async () => {
    const { db, transaction } = createDb();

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
    expect(prepareImagesUpload).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("devuelve 500 sin escribir si la preparación lanza una excepción", async () => {
    const { db, transaction } = createDb();
    prepareImagesUpload.mockRejectedValue(new Error("unexpected"));

    const result = await run(db);

    expect(result).toMatchObject({ ok: false, status: 500, rolledBack: false });
    expect(transaction).not.toHaveBeenCalled();
  });
});
