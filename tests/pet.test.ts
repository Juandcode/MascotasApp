import { describe, expect, it, vi } from "vitest";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    orm: { public: { User: null as unknown } },
  },
}));

vi.mock("../src/server/infrastructure/prisma.ts", () => ({ prisma: prismaMock }));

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

import type { MyContext } from "../src/server/context.ts";
import { createLostPet, createPhotoLostPet } from "../src/server/graphql/mutations/PetMutation.ts";
import { getPet, getPets } from "../src/server/graphql/queries/PetQuery.ts";
import { callsTo, fakeCollection, mockOf, wasCalled } from "./helpers/fakeDb.ts";

const pet = {
  id: "0f3b9a2e-4c1d-4f7a-9e2b-1a2b3c4d5e6f",
  name: "Michi",
  description: "Gato negro con collar rojo",
  contact: "+52 555 000 0000",
  color: "negro",
  race: "gato",
  state: "LOST",
  latitude: 10.5,
  longitude: -66.9,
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
  const petLost = fakeCollection({
    all: vi.fn().mockResolvedValue([pet]),
    first: vi.fn().mockResolvedValue(pet),
    create: vi.fn().mockResolvedValue(pet),
  });

  const user = fakeCollection({
    first: vi.fn().mockResolvedValue(localUser),
    create: vi.fn().mockResolvedValue(localUser),
  });
  prismaMock.orm.public.User = user;

  const context = {
    db: { orm: { public: { PetLost: petLost, User: user } } },
    auth: authenticated ? auth : null,
  } as unknown as MyContext;

  return { petLost, user, context };
}

const input = {
  name: "Michi",
  description: "Gato negro con collar rojo",
  contact: "+52 555 000 0000",
  color: "negro",
  race: "gato",
  status: "LOST" as const,
  latitude: 10.5,
  longitude: -66.9,
};

describe("PetLost queries", () => {
  it("returns pets ordered by createdAt desc", async () => {
    const { petLost, context } = createContext();
    const pets = await getPets({}, {}, context, {} as never);

    expect(pets).toEqual([pet]);
    expect(callsTo(petLost, "include").map((call) => call.args)).toEqual([["user"], ["photos"]]);
    expect(wasCalled(petLost, "orderBy")).toBe(true);
    expect(mockOf(petLost, "all")).toHaveBeenCalled();
  });

  it("looks up a pet by UUID", async () => {
    const { petLost, context } = createContext();
    const petById = await getPet({}, { id: pet.id }, context, {} as never);

    expect(petById).toEqual(pet);
    expect(mockOf(petLost, "first")).toHaveBeenCalledWith({ id: pet.id });
  });

  it("rejects an id that is not a UUID", async () => {
    const { petLost, context } = createContext();

    await expect(async () => getPet({}, { id: "1" }, context, {} as never)).rejects.toMatchObject({
      extensions: { code: "BAD_USER_INPUT" },
    });
    expect(mockOf(petLost, "first")).not.toHaveBeenCalled();
  });
});

describe("PetLost mutations", () => {
  it("crea la mascota con el input y mapea status a state", async () => {
    const { petLost, context } = createContext();

    const created = await createLostPet({}, { input }, context, {} as never);

    expect(created).toEqual(pet);
    expect(callsTo(petLost, "include").map((call) => call.args)).toEqual([["user"]]);

    const [createdInput] = mockOf(petLost, "create").mock.calls[0] as [Record<string, unknown>];
    expect(createdInput).toMatchObject({
      name: input.name,
      description: input.description,
      contact: input.contact,
      color: input.color,
      race: input.race,
      state: "LOST",
      latitude: input.latitude,
      longitude: input.longitude,
    });
    expect(typeof createdInput.user).toBe("function");
  });

  it("acepta status FOUND", async () => {
    const { petLost, context } = createContext();

    await createLostPet({}, { input: { ...input, status: "FOUND" } }, context, {} as never);

    const [createdInput] = mockOf(petLost, "create").mock.calls[0] as [Record<string, unknown>];
    expect(createdInput.state).toBe("FOUND");
  });

  it("rechaza la entrada sin descripción", async () => {
    const { petLost, context } = createContext();
    const withoutDescription = {
      name: input.name,
      contact: input.contact,
      color: input.color,
      race: input.race,
      status: input.status,
      latitude: input.latitude,
      longitude: input.longitude,
    };

    await expect(
      createLostPet({}, { input: withoutDescription as never }, context, {} as never),
    ).rejects.toMatchObject({ extensions: { code: "BAD_USER_INPUT" } });
    expect(mockOf(petLost, "create")).not.toHaveBeenCalled();
  });

  it("aprovisiona el usuario del token antes de crear la mascota", async () => {
    const { user, context } = createContext();

    await createLostPet({}, { input }, context, {} as never);

    expect(callsTo(user, "include").map((call) => call.args)).toEqual([["pets"]]);
    expect(wasCalled(user, "where")).toBe(true);
    expect(mockOf(user, "first")).toHaveBeenCalled();
  });

  it("creates a photo for an existing pet", async () => {
    const photo = {
      id: "3d9e4f56-7081-4c0b-9e2f-3a4b5c6d7e8f",
      petId: pet.id,
      key: "uploads/key.png",
      url: "https://bucket/uploads/key.png",
    };
    const photoPetLost = fakeCollection({
      create: vi.fn().mockResolvedValue(photo),
    });
    const transaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ orm: { public: { PhotoPetLost: photoPetLost } } }),
    );
    const context = {
      db: { orm: { public: { PhotoPetLost: photoPetLost } }, transaction },
      auth,
    } as unknown as MyContext;
    const photoInput = { key: photo.key, url: photo.url, petId: pet.id };

    const created = await createPhotoLostPet({}, { input: photoInput }, context, {} as never);

    expect(created).toEqual(photo);
    expect(callsTo(photoPetLost, "include").map((call) => call.args)).toEqual([["petLost"]]);
    expect(mockOf(photoPetLost, "create").mock.calls[0]).toEqual([photoInput]);
  });

  it("rejects a photo with an invalid pet id", async () => {
    const create = vi.fn();
    const photoPetLost = fakeCollection({ create });
    const context = {
      db: { orm: { public: { PhotoPetLost: photoPetLost } } },
      auth,
    } as unknown as MyContext;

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
    const { petLost, context } = createContext(false);

    await expect(createLostPet({}, { input }, context, {} as never)).rejects.toMatchObject({
      extensions: { code: "UNAUTHENTICATED" },
    });
    expect(mockOf(petLost, "create")).not.toHaveBeenCalled();
  });

  it("rejects createPhotoLostPet without an authenticated user", async () => {
    const create = vi.fn();
    const photoPetLost = fakeCollection({ create });
    const context = {
      db: { orm: { public: { PhotoPetLost: photoPetLost } } },
      auth: null,
    } as unknown as MyContext;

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
