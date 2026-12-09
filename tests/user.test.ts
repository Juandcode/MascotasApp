import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.ts";
import type { MyContext } from "../src/server/context.ts";
import { createUser } from "../src/server/graphql/mutations/UserMutation.ts";
import { getUser, getUsers } from "../src/server/graphql/queries/UserQuery.ts";

const { resolveClerkProfile } = vi.hoisted(() => ({ resolveClerkProfile: vi.fn() }));

vi.mock("../src/server/auth/clerkProfile.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/auth/clerkProfile.ts")>();
  return { ...actual, resolveClerkProfile };
});

type UserDelegate = PrismaClient["user"];

const user = {
  id: "8f1f0b18-6b33-4a1e-9b23-7a9f1a0f0f0f",
  name: "Ana",
  lastName: "Perez",
  email: "ana@example.com",
  pets: [],
};

const auth = { userId: "user_test", sessionId: "sess_test", claims: {} };

function createContext(authenticated = true) {
  const delegate = {
    findMany: vi.fn().mockResolvedValue([user]),
    findUnique: vi.fn().mockResolvedValue(user),
    create: vi.fn().mockResolvedValue(user),
    upsert: vi.fn().mockResolvedValue(user),
  };

  const context = {
    db: { user: delegate as unknown as UserDelegate },
    auth: authenticated ? auth : null,
  } as MyContext;

  return { delegate, context };
}

beforeEach(() => {
  resolveClerkProfile.mockReset();
  resolveClerkProfile.mockResolvedValue({
    clerkUserId: "user_test",
    email: "ana@example.com",
    firstName: "Ana",
    lastName: "Perez",
  });
});

describe("User queries", () => {
  it("returns users ordered by name with their pets", async () => {
    const { delegate, context } = createContext();
    const users = await getUsers({}, {}, context, {} as never);

    expect(users).toEqual([user]);
    expect(delegate.findMany).toHaveBeenCalledWith({
      orderBy: { name: "asc" },
      include: { pets: true },
    });
  });

  it("returns a user by id with their pets", async () => {
    const { delegate, context } = createContext();
    const userById = await getUser({}, { id: user.id }, context, {} as never);

    expect(userById).toEqual(user);
    expect(delegate.findUnique).toHaveBeenCalledWith({
      where: { id: user.id },
      include: { pets: true },
    });
  });

  it("rejects users without an authenticated user", async () => {
    const { delegate, context } = createContext(false);

    await expect(async () => getUsers({}, {}, context, {} as never)).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(delegate.findMany).not.toHaveBeenCalled();
  });
});

describe("createUser mutation", () => {
  it("aprovisiona el usuario local desde el token y hace upsert por email", async () => {
    const { delegate, context } = createContext();

    const created = await createUser({}, {}, context, {} as never);

    expect(created).toEqual(user);
    expect(delegate.upsert).toHaveBeenCalledWith({
      where: { email: "ana@example.com" },
      create: { email: "ana@example.com", name: "Ana", lastName: "Perez" },
      update: {},
      include: { pets: true },
    });
  });

  it("rejects createUser without an authenticated user", async () => {
    const { delegate, context } = createContext(false);

    await expect(createUser({}, {}, context, {} as never)).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(delegate.upsert).not.toHaveBeenCalled();
  });

  it("rechaza la cuenta sin email verificado", async () => {
    const { delegate, context } = createContext();
    const { ClerkProfileError } = await import("../src/server/auth/clerkProfile.ts");
    resolveClerkProfile.mockRejectedValue(new ClerkProfileError("missing_email"));

    await expect(createUser({}, {}, context, {} as never)).rejects.toMatchObject({
      extensions: { code: "ACCOUNT_INCOMPLETE" },
    });
    expect(delegate.upsert).not.toHaveBeenCalled();
  });
});
