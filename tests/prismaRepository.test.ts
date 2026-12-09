import { describe, expect, it, vi } from "vitest";
import { Prisma, type PrismaClient } from "../src/generated/prisma/client.ts";
import { prismaRepository } from "../src/server/express/repositories/prismaRepository.ts";

const CLIENT_VERSION = "7.10.1";

const input = {
  email: "ana@example.com",
  name: "Ana",
  lastName: "Perez",
};

function uniqueEmailConflict() {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: CLIENT_VERSION,
    meta: {
      modelName: "User",
      driverAdapterError: {
        name: "DriverAdapterError",
        cause: {
          kind: "UniqueConstraintViolation",
          constraint: { index: "user_email_key", table: "user" },
        },
      },
    },
  });
}

function otherUniqueConflict() {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: CLIENT_VERSION,
    meta: { modelName: "PetLost", target: ["name"] },
  });
}

function createDb() {
  const upsert = vi.fn();
  const findUnique = vi.fn();

  return {
    upsert,
    findUnique,
    db: { user: { upsert, findUnique } } as unknown as PrismaClient,
  };
}

describe("prismaRepository.findOrCreateUserByEmail", () => {
  it("crea el usuario cuando no existe", async () => {
    const { upsert, findUnique, db } = createDb();
    const user = { id: "uuid", ...input, pets: [] };
    upsert.mockResolvedValue(user);

    await expect(prismaRepository(db).findOrCreateUserByEmail(input)).resolves.toBe(user);

    expect(upsert).toHaveBeenCalledWith({
      where: { email: input.email },
      create: input,
      update: {},
      include: { pets: true },
    });
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("no actualiza nada cuando la cuenta ya existe", async () => {
    const { upsert, db } = createDb();
    const existing = { id: "uuid", email: input.email, name: "Nombre viejo", lastName: "", pets: [] };
    upsert.mockResolvedValue(existing);

    await expect(prismaRepository(db).findOrCreateUserByEmail(input)).resolves.toBe(existing);

    const [{ update }] = upsert.mock.calls[0] as [{ update: Record<string, unknown> }];
    expect(update).toStrictEqual({});
  });

  it("devuelve la fila ganadora cuando otra petición creó el email primero", async () => {
    const { upsert, findUnique, db } = createDb();
    const existing = { id: "uuid", ...input, pets: [] };
    upsert.mockRejectedValue(uniqueEmailConflict());
    findUnique.mockResolvedValue(existing);

    await expect(prismaRepository(db).findOrCreateUserByEmail(input)).resolves.toBe(existing);

    expect(findUnique).toHaveBeenCalledWith({
      where: { email: input.email },
      include: { pets: true },
    });
  });

  it("propaga un P2002 de otra constraint", async () => {
    const { upsert, findUnique, db } = createDb();
    const error = otherUniqueConflict();
    upsert.mockRejectedValue(error);

    await expect(prismaRepository(db).findOrCreateUserByEmail(input)).rejects.toBe(error);

    expect(findUnique).not.toHaveBeenCalled();
  });

  it("propaga el error original si la fila ya no existe", async () => {
    const { upsert, findUnique, db } = createDb();
    const error = uniqueEmailConflict();
    upsert.mockRejectedValue(error);
    findUnique.mockResolvedValue(null);

    await expect(prismaRepository(db).findOrCreateUserByEmail(input)).rejects.toBe(error);
  });

  it("propaga errores que no son de Prisma", async () => {
    const { upsert, findUnique, db } = createDb();
    const error = new Error("connection lost");
    upsert.mockRejectedValue(error);

    await expect(prismaRepository(db).findOrCreateUserByEmail(input)).rejects.toBe(error);

    expect(findUnique).not.toHaveBeenCalled();
  });
});
