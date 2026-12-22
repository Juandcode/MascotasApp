import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MyContext } from "../src/server/context.ts";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    orm: { public: { User: null as unknown } },
  },
}));

vi.mock("../src/server/infrastructure/prisma.ts", () => ({ prisma: prismaMock }));

import { createUser } from "../src/server/graphql/mutations/UserMutation.ts";
import { getUser, getUsers } from "../src/server/graphql/queries/UserQuery.ts";
import { callsTo, fakeCollection, mockOf, wasCalled } from "./helpers/fakeDb.ts";

const { resolveClerkProfile } = vi.hoisted(() => ({ resolveClerkProfile: vi.fn() }));

vi.mock("../src/server/auth/clerkProfile.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/auth/clerkProfile.ts")>();
  return { ...actual, resolveClerkProfile };
});

const user = {
  id: "8f1f0b18-6b33-4a1e-9b23-7a9f1a0f0f0f",
  name: "Ana",
  lastName: "Perez",
  email: "ana@example.com",
  pets: [],
};

const auth = { userId: "user_test", sessionId: "sess_test", claims: {} };

function createContext(authenticated = true) {
  const collection = fakeCollection({
    all: vi.fn().mockResolvedValue([user]),
    first: vi.fn().mockResolvedValue(user),
    create: vi.fn().mockResolvedValue(user),
  });
  prismaMock.orm.public.User = collection;

  const context = {
    db: { orm: { public: { User: collection } } },
    auth: authenticated ? auth : null,
  } as unknown as MyContext;

  return { collection, context };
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
    const { collection, context } = createContext();
    const users = await getUsers({}, {}, context, {} as never);

    expect(users).toEqual([user]);
    expect(callsTo(collection, "include").map((call) => call.args)).toEqual([["pets"]]);
    expect(wasCalled(collection, "orderBy")).toBe(true);
    expect(mockOf(collection, "all")).toHaveBeenCalled();
  });

  it("returns a user by id with their pets", async () => {
    const { collection, context } = createContext();
    const userById = await getUser({}, { id: user.id }, context, {} as never);

    expect(userById).toEqual(user);
    expect(callsTo(collection, "include").map((call) => call.args)).toEqual([["pets"]]);
    expect(mockOf(collection, "first")).toHaveBeenCalledWith({ id: user.id });
  });

  it("rejects users without an authenticated user", async () => {
    const { collection, context } = createContext(false);

    await expect(async () => getUsers({}, {}, context, {} as never)).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(mockOf(collection, "all")).not.toHaveBeenCalled();
  });
});

describe("createUser mutation", () => {
  it("aprovisiona el usuario local desde el token y lo crea por email", async () => {
    const { collection, context } = createContext();
    mockOf(collection, "first").mockResolvedValue(null);

    const created = await createUser({}, {}, context, {} as never);

    expect(created).toEqual(user);
    expect(callsTo(collection, "include").map((call) => call.args)).toEqual([["pets"], ["pets"]]);
    expect(wasCalled(collection, "where")).toBe(true);
    expect(mockOf(collection, "create").mock.calls.map((call) => call[0])).toEqual([
      { email: "ana@example.com", name: "Ana", lastName: "Perez" },
    ]);
  });

  it("rejects createUser without an authenticated user", async () => {
    const { collection, context } = createContext(false);

    await expect(createUser({}, {}, context, {} as never)).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(mockOf(collection, "create")).not.toHaveBeenCalled();
    expect(mockOf(collection, "first")).not.toHaveBeenCalled();
  });

  it("rechaza la cuenta sin email verificado", async () => {
    const { collection, context } = createContext();
    const { ClerkProfileError } = await import("../src/server/auth/clerkProfile.ts");
    resolveClerkProfile.mockRejectedValue(new ClerkProfileError("missing_email"));

    await expect(createUser({}, {}, context, {} as never)).rejects.toMatchObject({
      extensions: { code: "ACCOUNT_INCOMPLETE" },
    });
    expect(mockOf(collection, "create")).not.toHaveBeenCalled();
  });
});
