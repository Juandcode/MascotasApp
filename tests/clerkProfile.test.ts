import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ClerkProfileError,
  fetchProfileFromClerk,
  profileFromClaims,
  resolveClerkProfile,
  type ClerkProfile,
} from "../src/server/auth/clerkProfile.ts";
import type { AuthUser } from "../src/server/auth/clerk.ts";

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));

vi.mock("@clerk/backend", () => ({
  createClerkClient: () => ({ users: { getUser } }),
}));

const auth: AuthUser = { userId: "user_test", sessionId: "sess_test", claims: {} };

const clerkUser = {
  firstName: "Ana",
  lastName: "Perez",
  primaryEmailAddressId: "idn_primary",
  emailAddresses: [
    { id: "idn_secondary", emailAddress: "otra@example.com" },
    { id: "idn_primary", emailAddress: "Ana@Example.com" },
  ],
};

const originalSecret = process.env.CLERK_SECRET_KEY;

beforeEach(() => {
  getUser.mockReset();
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
});

afterEach(() => {
  if (originalSecret === undefined) {
    delete process.env.CLERK_SECRET_KEY;
  } else {
    process.env.CLERK_SECRET_KEY = originalSecret;
  }
});

describe("profileFromClaims", () => {
  it("lee email, nombre y apellido de los claims verificados", () => {
    const profile = profileFromClaims({
      ...auth,
      claims: { email: "ana@example.com", first_name: "Ana", last_name: "Perez" },
    });

    expect(profile).toEqual<ClerkProfile>({
      clerkUserId: "user_test",
      email: "ana@example.com",
      firstName: "Ana",
      lastName: "Perez",
    });
  });

  it("deriva nombre y apellido desde full_name", () => {
    const profile = profileFromClaims({
      ...auth,
      claims: { email: "ana@example.com", full_name: "Ana Maria Perez" },
    });

    expect(profile?.firstName).toBe("Ana");
    expect(profile?.lastName).toBe("Maria Perez");
  });

  it("devuelve null cuando el token no trae email (caso por defecto de Clerk)", () => {
    expect(profileFromClaims(auth)).toBeNull();
  });

  it("ignora un email con formato inválido", () => {
    expect(profileFromClaims({ ...auth, claims: { email: "no-es-email" } })).toBeNull();
  });

  it("devuelve null si solo viene el email (prefiere la Backend API para el nombre)", () => {
    expect(profileFromClaims({ ...auth, claims: { email: "ana@example.com" } })).toBeNull();
  });
});

describe("fetchProfileFromClerk", () => {
  it("usa el email primario verificado", async () => {
    getUser.mockResolvedValue(clerkUser);

    const profile = await fetchProfileFromClerk("user_test");

    expect(getUser).toHaveBeenCalledWith("user_test");
    expect(profile).toEqual<ClerkProfile>({
      clerkUserId: "user_test",
      email: "Ana@Example.com",
      firstName: "Ana",
      lastName: "Perez",
    });
  });

  it("falla con missing_email si la cuenta no tiene correo", async () => {
    getUser.mockResolvedValue({ ...clerkUser, emailAddresses: [], primaryEmailAddressId: null });

    await expect(fetchProfileFromClerk("user_test")).rejects.toMatchObject({
      reason: "missing_email",
    });
  });

  it("falla con not_configured sin CLERK_SECRET_KEY", async () => {
    delete process.env.CLERK_SECRET_KEY;

    await expect(fetchProfileFromClerk("user_test")).rejects.toMatchObject({
      reason: "not_configured",
    });
    expect(getUser).not.toHaveBeenCalled();
  });

  it("mapea errores de Clerk a clerk_unavailable", async () => {
    getUser.mockRejectedValue(new Error("network down"));

    const error = await fetchProfileFromClerk("user_test").catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(ClerkProfileError);
    expect((error as ClerkProfileError).reason).toBe("clerk_unavailable");
  });
});

describe("resolveClerkProfile", () => {
  it("no llama a Clerk cuando el token trae los datos", async () => {
    const profile = await resolveClerkProfile({
      ...auth,
      claims: { email: "ana@example.com", first_name: "Ana", last_name: "Perez" },
    });

    expect(profile.email).toBe("ana@example.com");
    expect(getUser).not.toHaveBeenCalled();
  });

  it("cae a la Backend API cuando el token no trae email", async () => {
    getUser.mockResolvedValue(clerkUser);

    const profile = await resolveClerkProfile(auth);

    expect(getUser).toHaveBeenCalledWith("user_test");
    expect(profile.firstName).toBe("Ana");
  });
});
