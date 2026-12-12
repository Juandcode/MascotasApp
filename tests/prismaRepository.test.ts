import { describe, expect, it, vi } from "vitest";
import { prismaRepository } from "../src/server/express/repositories/prismaRepository.ts";
import { callsTo, fakeCollection, mockOf } from "./helpers/fakeDb.ts";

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

function createDb() {
  const user = fakeCollection({
    first: vi.fn(),
    create: vi.fn(),
  });

  return { user, db: { orm: { public: { User: user } } } };
}

describe("prismaRepository.findOrCreateUserByEmail", () => {
  it("crea el usuario cuando no existe", async () => {
    const { user, db } = createDb();
    const created = { id: "uuid", ...input, pets: [] };
    mockOf(user, "first").mockResolvedValue(null);
    mockOf(user, "create").mockResolvedValue(created);

    await expect(prismaRepository(db as never).findOrCreateUserByEmail(input)).resolves.toBe(
      created,
    );

    expect(callsTo(user, "include").map((call) => call.args)).toEqual([["pets"], ["pets"]]);
    expect(mockOf(user, "create").mock.calls[0]).toEqual([input]);
  });

  it("no crea nada cuando la cuenta ya existe", async () => {
    const { user, db } = createDb();
    const existing = {
      id: "uuid",
      email: input.email,
      name: "Nombre viejo",
      lastName: "",
      pets: [],
    };
    mockOf(user, "first").mockResolvedValue(existing);

    await expect(prismaRepository(db as never).findOrCreateUserByEmail(input)).resolves.toBe(
      existing,
    );

    expect(mockOf(user, "create")).not.toHaveBeenCalled();
  });

  it("devuelve la fila ganadora cuando otra petición creó el email primero", async () => {
    const { user, db } = createDb();
    const existing = { id: "uuid", ...input, pets: [] };
    mockOf(user, "first").mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
    mockOf(user, "create").mockRejectedValue(uniqueEmailConflict());

    await expect(prismaRepository(db as never).findOrCreateUserByEmail(input)).resolves.toBe(
      existing,
    );

    expect(mockOf(user, "first")).toHaveBeenCalledTimes(2);
  });

  it("encuentra la violación única aunque venga envuelta en un cause", async () => {
    const { user, db } = createDb();
    const existing = { id: "uuid", ...input, pets: [] };
    mockOf(user, "first").mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
    mockOf(user, "create").mockRejectedValue(
      new Error("insert failed", { cause: uniqueEmailConflict() }),
    );

    await expect(prismaRepository(db as never).findOrCreateUserByEmail(input)).resolves.toBe(
      existing,
    );
  });

  it("propaga un 23505 de otra constraint", async () => {
    const { user, db } = createDb();
    const error = sqlError("pet_lost_pkey");
    mockOf(user, "first").mockResolvedValue(null);
    mockOf(user, "create").mockRejectedValue(error);

    await expect(prismaRepository(db as never).findOrCreateUserByEmail(input)).rejects.toBe(error);

    expect(mockOf(user, "first")).toHaveBeenCalledTimes(1);
  });

  it("propaga el error original si la fila ganadora ya no existe", async () => {
    const { user, db } = createDb();
    const error = uniqueEmailConflict();
    mockOf(user, "first").mockResolvedValue(null);
    mockOf(user, "create").mockRejectedValue(error);

    await expect(prismaRepository(db as never).findOrCreateUserByEmail(input)).rejects.toBe(error);
  });

  it("propaga errores que no son del driver SQL", async () => {
    const { user, db } = createDb();
    const error = new Error("connection lost");
    mockOf(user, "first").mockResolvedValue(null);
    mockOf(user, "create").mockRejectedValue(error);

    await expect(prismaRepository(db as never).findOrCreateUserByEmail(input)).rejects.toBe(error);
  });
});
