import { describe, expect, it, vi } from "vitest";

vi.mock("../src/server/auth/clerkProfile.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/auth/clerkProfile.ts")>();

  return {
    ...actual,
    resolveClerkProfile: vi.fn().mockResolvedValue({
      clerkUserId: "user_test",
      email: "ana@example.com",
      firstName: "Ana",
      lastName: "Perez",
    }),
  };
});

import type { PrismaClient } from "../src/generated/prisma/client.ts";
import type { MyContext } from "../src/server/context.ts";
import { createLostPet, createPhotoLostPet } from "../src/server/graphql/mutations/PetMutation.ts";
import { getPet, getPets } from "../src/server/graphql/queries/PetQuery.ts";

type PetLostDelegate = PrismaClient["petLost"];

const pet = {
  id: "0f3b9a2e-4c1d-4f7a-9e2b-1a2b3c4d5e6f",
  name: "Michi",
  description: "Gato negro con collar rojo",
  contact: "+52 555 000 0000",
  color: "negro",
  race: "gato",
  state: "LOST",
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  userId: "8f1f0b18-6b33-4a1e-9b23-7a9f1a0f0f0f",
};

const auth = { userId: "user_test", sessionId: "sess_test", claims: {} };

const localUser = {
  id: "8f1f0b18-6b33-4a1e-9b23-7a9f1a0f0f0f",
  email: "ana@example.com",
  name: "Ana",
  lastName: "Perez",
  pets: [],
};

function createContext(authenticated = true) {
  const delegate = {
    findMany: vi.fn().mockResolvedValue([pet]),
    findUnique: vi.fn().mockResolvedValue(pet),
    create: vi.fn().mockResolvedValue(pet),
  };

  const userDelegate = {
    upsert: vi.fn().mockResolvedValue(localUser),
    findUnique: vi.fn().mockResolvedValue(localUser),
  };

  const context = {
    db: {
      petLost: delegate as unknown as PetLostDelegate,
      user: userDelegate as unknown as PrismaClient["user"],
    },
    auth: authenticated ? auth : null,
  } as MyContext;

  return { delegate, userDelegate, context };
}

const input = {
  name: "Michi",
  description: "Gato negro con collar rojo",
  contact: "+52 555 000 0000",
  color: "negro",
  race: "gato",
  status: "LOST" as const,
};

describe("PetLost queries", () => {
  it("returns pets ordered by createdAt desc", async () => {
    const { delegate, context } = createContext();
    const pets = await getPets({}, {}, context, {} as never);

    expect(pets).toEqual([pet]);
    expect(delegate.findMany).toHaveBeenCalledWith({
      orderBy: { createdAt: "desc" },
      include: { user: true, photos: true },
    });
  });

  it("looks up a pet by UUID", async () => {
    const { delegate, context } = createContext();
    const petById = await getPet({}, { id: pet.id }, context, {} as never);

    expect(petById).toEqual(pet);
    expect(delegate.findUnique).toHaveBeenCalledWith({
      where: { id: pet.id },
      include: { user: true },
    });
  });

  it("rejects an id that is not a UUID", async () => {
    const { delegate, context } = createContext();

    await expect(async () => getPet({}, { id: "1" }, context, {} as never)).rejects.toMatchObject({
      extensions: { code: "BAD_USER_INPUT" },
    });
    expect(delegate.findUnique).not.toHaveBeenCalled();
  });
});

describe("PetLost mutations", () => {
  it("crea la mascota con el input y mapea status a state", async () => {
    const { delegate, context } = createContext();

    const created = await createLostPet({}, { input }, context, {} as never);

    expect(created).toEqual(pet);
    expect(delegate.create).toHaveBeenCalledWith({
      data: {
        name: input.name,
        description: input.description,
        contact: input.contact,
        color: input.color,
        race: input.race,
        state: "LOST",
        user: { connect: { email: "ana@example.com" } },
      },
      include: { user: true },
    });
  });

  it("acepta status FOUND", async () => {
    const { delegate, context } = createContext();

    await createLostPet({}, { input: { ...input, status: "FOUND" } }, context, {} as never);

    expect(delegate.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ state: "FOUND" }) }),
    );
  });

  it("rechaza la entrada sin descripción", async () => {
    const { delegate, context } = createContext();
    const withoutDescription = {
      name: input.name,
      contact: input.contact,
      color: input.color,
      race: input.race,
      status: input.status,
    };

    await expect(
      createLostPet({}, { input: withoutDescription as never }, context, {} as never),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(delegate.create).not.toHaveBeenCalled();
  });

  it("aprovisiona el usuario del token antes de crear la mascota", async () => {
    const { userDelegate, context } = createContext();

    await createLostPet({}, { input }, context, {} as never);

    expect(userDelegate.upsert).toHaveBeenCalledWith({
      where: { email: "ana@example.com" },
      create: { email: "ana@example.com", name: "Ana", lastName: "Perez" },
      update: {},
      include: { pets: true },
    });
  });

  it("creates a photo for an existing pet", async () => {
    const photo = {
      id: "3d9e4f56-7081-4c0b-9e2f-3a4b5c6d7e8f",
      petId: pet.id,
      key: "uploads/key.png",
      url: "https://bucket/uploads/key.png",
    };
    const create = vi.fn().mockResolvedValue(photo);
    const context = {
      db: {
        photoPetLost: { create },
        $transaction: vi
          .fn()
          .mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) =>
            fn({ photoPetLost: { create } }),
          ),
      },
      auth,
    } as unknown as MyContext;
    const photoInput = { key: photo.key, url: photo.url, petId: pet.id };

    const created = await createPhotoLostPet({}, { input: photoInput }, context, {} as never);

    expect(created).toEqual(photo);
    expect(create).toHaveBeenCalledWith({ data: photoInput, include: { petLost: true } });
  });

  it("rejects a photo with an invalid pet id", async () => {
    const create = vi.fn();
    const context = { db: { photoPetLost: { create } }, auth } as unknown as MyContext;

    await expect(
      createPhotoLostPet(
        {},
        { input: { key: "uploads/key.png", url: "https://bucket/key.png", petId: "1" } },
        context,
        {} as never,
      ),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(create).not.toHaveBeenCalled();
  });

  it("rejects createLostPet without an authenticated user", async () => {
    const { delegate, context } = createContext(false);

    await expect(createLostPet({}, { input }, context, {} as never)).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(delegate.create).not.toHaveBeenCalled();
  });

  it("rejects createPhotoLostPet without an authenticated user", async () => {
    const create = vi.fn();
    const context = { db: { photoPetLost: { create } }, auth: null } as unknown as MyContext;

    await expect(
      createPhotoLostPet(
        {},
        { input: { key: "uploads/key.png", url: "https://bucket/key.png", petId: pet.id } },
        context,
        {} as never,
      ),
    ).rejects.toMatchObject({ extensions: { code: "UNAUTHENTICATED" } });
    expect(create).not.toHaveBeenCalled();
  });
});
