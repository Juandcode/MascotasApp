import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.ts";
import { findOrCreateUserFromProfile } from "../src/server/express/services/userAccount.ts";

function createDb() {
  const upsert = vi.fn().mockImplementation(async ({ create }) => ({ id: "uuid", ...create }));

  return { upsert, db: { user: { upsert } } as unknown as PrismaClient };
}

describe("findOrCreateUserFromProfile", () => {
  it("normaliza el email y resuelve el nombre sin actualizar cuentas existentes", async () => {
    const { upsert, db } = createDb();

    await findOrCreateUserFromProfile(
      {
        clerkUserId: "user_test",
        email: "  Ana@Example.COM ",
        firstName: "Ana",
        lastName: "Perez",
      },
      db,
    );

    expect(upsert).toHaveBeenCalledWith({
      where: { email: "ana@example.com" },
      create: { email: "ana@example.com", name: "Ana", lastName: "Perez" },
      update: {},
      include: { pets: true },
    });
  });

  it("usa la parte local del email cuando el token no trae nombre", async () => {
    const { upsert, db } = createDb();

    await findOrCreateUserFromProfile(
      { clerkUserId: "user_test", email: "mascotas@example.com", firstName: "", lastName: "" },
      db,
    );

    expect(upsert).toHaveBeenCalledWith({
      where: { email: "mascotas@example.com" },
      create: { email: "mascotas@example.com", name: "mascotas", lastName: "" },
      update: {},
      include: { pets: true },
    });
  });
});
