import { describe, expect, it, vi } from "vitest";
import { findOrCreateUserFromProfile } from "../src/server/express/services/userAccount.ts";
import { fakeCollection, mockOf } from "./helpers/fakeDb.ts";

function createDb() {
  const user = fakeCollection({
    first: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockImplementation(async (create: Record<string, unknown>) => ({
      id: "uuid",
      ...create,
    })),
  });

  return { user, db: { orm: { public: { User: user } } } };
}

describe("findOrCreateUserFromProfile", () => {
  it("normaliza el email y resuelve el nombre sin actualizar cuentas existentes", async () => {
    const { user, db } = createDb();

    await findOrCreateUserFromProfile(
      {
        clerkUserId: "user_test",
        email: "  Ana@Example.COM ",
        firstName: "Ana",
        lastName: "Perez",
      },
      db as never,
    );

    expect(mockOf(user, "create").mock.calls.map((call) => call[0])).toEqual([
      { email: "ana@example.com", name: "Ana", lastName: "Perez" },
    ]);
  });

  it("usa la parte local del email cuando el token no trae nombre", async () => {
    const { user, db } = createDb();
    mockOf(user, "first").mockResolvedValue(null);

    await findOrCreateUserFromProfile(
      { clerkUserId: "user_test", email: "mascotas@example.com", firstName: "", lastName: "" },
      db as never,
    );

    expect(mockOf(user, "create").mock.calls.map((call) => call[0])).toEqual([
      { email: "mascotas@example.com", name: "mascotas", lastName: "" },
    ]);
  });

  it("devuelve la cuenta existente sin crearla de nuevo", async () => {
    const { user, db } = createDb();
    const existing = { id: "uuid", email: "ana@example.com", name: "Ana", lastName: "Perez" };
    mockOf(user, "first").mockResolvedValue(existing);

    await expect(
      findOrCreateUserFromProfile(
        { clerkUserId: "user_test", email: "ana@example.com", firstName: "Ana", lastName: "Perez" },
        db as never,
      ),
    ).resolves.toBe(existing);

    expect(mockOf(user, "create")).not.toHaveBeenCalled();
  });
});
