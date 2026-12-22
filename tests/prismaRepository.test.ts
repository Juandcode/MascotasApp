import { beforeEach, describe, expect, it, vi } from "vitest";
import { callsTo, fakeCollection, mockOf } from "./helpers/fakeDb.ts";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    orm: {
      public: {
        User: null as unknown,
        PetLost: null as unknown,
      },
    },
    raw: {
      sql: vi.fn(),
    },
    query: vi.fn(),
    execute: vi.fn(),
  },
}));

vi.mock("../src/server/infrastructure/prisma.ts", () => ({ prisma: prismaMock }));

import { prismaRepository } from "../src/server/express/repositories/prismaRepository.ts";

const input = {
  email: "ana@example.com",
  name: "Ana",
  lastName: "Perez",
};

/** Error del driver con la forma de `SqlQueryError` de Prisma 8. */
function sqlError(constraint: string) {
  return Object.assign(new Error("Unique constraint failed"), {
    kind: "sql_query",
    sqlState: "23505",
    constraint,
  });
}

function uniqueEmailConflict() {
  return sqlError("user_email_key");
}

function createUserCollection() {
  const user = fakeCollection({
    first: vi.fn(),
    create: vi.fn(),
  });

  prismaMock.orm.public.User = user;
  return user;
}

beforeEach(() => {
  prismaMock.raw.sql.mockReset();
  prismaMock.query.mockReset();
  prismaMock.execute.mockReset();
  prismaMock.orm.public.User = null;
  prismaMock.orm.public.PetLost = null;
});

describe("prismaRepository.findOrCreateUserByEmail", () => {
  it("crea el usuario cuando no existe", async () => {
    const user = createUserCollection();
    const created = { id: "uuid", ...input, pets: [] };
    mockOf(user, "first").mockResolvedValue(null);
    mockOf(user, "create").mockResolvedValue(created);

    await expect(prismaRepository.findOrCreateUserByEmail(input)).resolves.toBe(created);

    expect(callsTo(user, "include").map((call) => call.args)).toEqual([["pets"], ["pets"]]);
    expect(mockOf(user, "create").mock.calls[0]).toEqual([input]);
  });

  it("no crea nada cuando la cuenta ya existe", async () => {
    const user = createUserCollection();
    const existing = {
      id: "uuid",
      email: input.email,
      name: "Nombre viejo",
      lastName: "",
      pets: [],
    };
    mockOf(user, "first").mockResolvedValue(existing);

    await expect(prismaRepository.findOrCreateUserByEmail(input)).resolves.toBe(existing);

    expect(mockOf(user, "create")).not.toHaveBeenCalled();
  });

  it("devuelve la fila ganadora cuando otra petición creó el email primero", async () => {
    const user = createUserCollection();
    const existing = { id: "uuid", ...input, pets: [] };
    mockOf(user, "first").mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
    mockOf(user, "create").mockRejectedValue(uniqueEmailConflict());

    await expect(prismaRepository.findOrCreateUserByEmail(input)).resolves.toBe(existing);

    expect(mockOf(user, "first")).toHaveBeenCalledTimes(2);
  });

  it("encuentra la violación única aunque venga envuelta en un cause", async () => {
    const user = createUserCollection();
    const existing = { id: "uuid", ...input, pets: [] };
    mockOf(user, "first").mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
    mockOf(user, "create").mockRejectedValue(
      new Error("insert failed", { cause: uniqueEmailConflict() }),
    );

    await expect(prismaRepository.findOrCreateUserByEmail(input)).resolves.toBe(existing);
  });

  it("propaga un 23505 de otra constraint", async () => {
    const user = createUserCollection();
    const error = sqlError("pet_lost_pkey");
    mockOf(user, "first").mockResolvedValue(null);
    mockOf(user, "create").mockRejectedValue(error);

    await expect(prismaRepository.findOrCreateUserByEmail(input)).rejects.toBe(error);

    expect(mockOf(user, "first")).toHaveBeenCalledTimes(1);
  });

  it("propaga el error original si la fila ganadora ya no existe", async () => {
    const user = createUserCollection();
    const error = uniqueEmailConflict();
    mockOf(user, "first").mockResolvedValue(null);
    mockOf(user, "create").mockRejectedValue(error);

    await expect(prismaRepository.findOrCreateUserByEmail(input)).rejects.toBe(error);
  });

  it("propaga errores que no son del driver SQL", async () => {
    const user = createUserCollection();
    const error = new Error("connection lost");
    mockOf(user, "first").mockResolvedValue(null);
    mockOf(user, "create").mockRejectedValue(error);

    await expect(prismaRepository.findOrCreateUserByEmail(input)).rejects.toBe(error);
  });
});

describe("prismaRepository.saveLostPetPhotos", () => {
  it("inserta cada foto con su embedding como literal vectorial", async () => {
    const plan = { kind: "insert-plan" };
    const build = vi.fn(() => plan);
    const affectedCount = vi.fn(() => ({ build }));
    prismaMock.raw.sql.mockReturnValue({ affectedCount });
    prismaMock.execute.mockResolvedValue(undefined);

    await prismaRepository.saveLostPetPhotos([
      { petId: "pet-1", url: "https://bucket/a.png", embedding: [0.1, 0.2] },
      { petId: "pet-1", url: "https://bucket/b.png", embedding: [0.3, 0.4] },
    ]);

    expect(prismaMock.execute).toHaveBeenCalledTimes(2);
    expect(prismaMock.execute).toHaveBeenNthCalledWith(1, plan);
    expect(prismaMock.execute).toHaveBeenNthCalledWith(2, plan);
    expect(affectedCount).toHaveBeenCalledTimes(2);

    const firstStrings = prismaMock.raw.sql.mock.calls[0][0] as TemplateStringsArray;
    const firstValues = prismaMock.raw.sql.mock.calls[0].slice(1);
    expect(firstStrings.join("?")).toContain('INSERT INTO "photopet_lost"');
    expect(firstValues).toEqual(["pet-1", "https://bucket/a.png", "[0.1,0.2]"]);

    const secondValues = prismaMock.raw.sql.mock.calls[1].slice(1);
    expect(secondValues).toEqual(["pet-1", "https://bucket/b.png", "[0.3,0.4]"]);
  });
});

describe("prismaRepository.fotosMasCercanas", () => {
  it("consulta las fotos con embedding más cercanas ordenadas por similitud", async () => {
    const plan = { kind: "select-plan" };
    const build = vi.fn(() => plan);
    const returnsRow = vi.fn(() => ({ build }));
    prismaMock.raw.sql.mockReturnValue({ returnsRow });
    const rows = [
      { petId: "pet-1", photoId: "photo-1", url: "https://bucket/a.png", similarity: 0.9 },
    ];
    prismaMock.query.mockResolvedValue(rows);

    const result = await prismaRepository.fotosMasCercanas([0.1, 0.2]);

    expect(result).toEqual(rows);
    expect(returnsRow).toHaveBeenCalledWith({
      petId: "pg/text@1",
      photoId: "pg/text@1",
      url: "pg/text@1",
      similarity: "pg/float8@1",
    });
    expect(prismaMock.query).toHaveBeenCalledWith(plan);

    const sql = (prismaMock.raw.sql.mock.calls[0][0] as TemplateStringsArray).join("?");
    expect(sql).toContain('FROM "photopet_lost"');
    expect(sql).toContain('"pet_id" AS "petId"');
    expect(sql).toContain('"id" AS "photoId"');
    expect(sql).toContain('"embedding" IS NOT NULL');
    expect(prismaMock.raw.sql.mock.calls[0].slice(1)).toEqual(["[0.1,0.2]", "[0.1,0.2]"]);
  });
});

describe("prismaRepository.findPetResumenByIds", () => {
  it("devuelve los resúmenes de las mascotas con las urls de sus fotos", async () => {
    const pets = [
      {
        id: "pet-1",
        name: "Firulais",
        color: "negro",
        race: null,
        photos: [{ url: "https://bucket/a.png" }],
      },
    ];
    const petLost = fakeCollection({
      all: vi.fn().mockResolvedValue(pets),
    });
    prismaMock.orm.public.PetLost = petLost;

    const result = await prismaRepository.findPetResumenByIds(["pet-1", "pet-2"]);

    expect(result).toEqual(pets);

    const whereCall = callsTo(petLost, "where")[0];
    expect(whereCall).toBeDefined();
    const inMock = vi.fn();
    const filter = whereCall.args[0] as (pet: { id: { in: typeof inMock } }) => unknown;
    filter({ id: { in: inMock } });
    expect(inMock).toHaveBeenCalledWith(["pet-1", "pet-2"]);

    const includeCall = callsTo(petLost, "include")[0];
    expect(includeCall.args[0]).toBe("photos");
    expect(typeof includeCall.args[1]).toBe("function");
    expect(callsTo(petLost, "select").map((call) => call.args)).toEqual([
      ["id", "name", "color", "race"],
    ]);
  });
});
