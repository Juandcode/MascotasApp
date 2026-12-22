import { beforeEach, describe, expect, it, vi } from "vitest";

const { findOrCreateUserByEmail } = vi.hoisted(() => ({
  findOrCreateUserByEmail: vi.fn(),
}));

vi.mock("../src/server/express/repositories/prismaRepository.ts", () => ({
  prismaRepository: { findOrCreateUserByEmail },
}));

import { findOrCreateUserFromProfile } from "../src/server/express/services/userAccount.ts";

beforeEach(() => {
  findOrCreateUserByEmail.mockReset();
});

describe("findOrCreateUserFromProfile", () => {
  it("normaliza el email y resuelve el nombre sin actualizar cuentas existentes", async () => {
    const created = { id: "uuid", email: "ana@example.com", name: "Ana", lastName: "Perez" };
    findOrCreateUserByEmail.mockResolvedValue(created);

    await expect(
      findOrCreateUserFromProfile({
        clerkUserId: "user_test",
        email: "  Ana@Example.COM ",
        firstName: "Ana",
        lastName: "Perez",
      }),
    ).resolves.toBe(created);

    expect(findOrCreateUserByEmail).toHaveBeenCalledWith({
      email: "ana@example.com",
      name: "Ana",
      lastName: "Perez",
    });
  });

  it("usa la parte local del email cuando el token no trae nombre", async () => {
    const created = { id: "uuid", email: "mascotas@example.com", name: "mascotas", lastName: "" };
    findOrCreateUserByEmail.mockResolvedValue(created);

    await findOrCreateUserFromProfile({
      clerkUserId: "user_test",
      email: "mascotas@example.com",
      firstName: "",
      lastName: "",
    });

    expect(findOrCreateUserByEmail).toHaveBeenCalledWith({
      email: "mascotas@example.com",
      name: "mascotas",
      lastName: "",
    });
  });

  it("devuelve la cuenta existente sin crearla de nuevo", async () => {
    const existing = { id: "uuid", email: "ana@example.com", name: "Ana", lastName: "Perez" };
    findOrCreateUserByEmail.mockResolvedValue(existing);

    await expect(
      findOrCreateUserFromProfile({
        clerkUserId: "user_test",
        email: "ana@example.com",
        firstName: "Ana",
        lastName: "Perez",
      }),
    ).resolves.toBe(existing);

    expect(findOrCreateUserByEmail).toHaveBeenCalledTimes(1);
  });
});
