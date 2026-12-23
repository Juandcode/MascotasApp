import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HttpResponseInit } from "@azure/functions";

const { createLostPetWithPhotos, resolveAuthFromHeader, requireCurrentUser } = vi.hoisted(() => {
  process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/test";
  process.env.RATE_LIMIT_UPLOAD_PER_MINUTE = "1000";
  process.env.RATE_LIMIT_GRAPHQL_PER_SECOND = "1000";
  process.env.RATE_LIMIT_GRAPHQL_PER_MINUTE = "1000";

  return {
    createLostPetWithPhotos: vi.fn(),
    resolveAuthFromHeader: vi.fn(),
    requireCurrentUser: vi.fn(),
  };
});

vi.mock("../src/server/express/routes/lostPets/createLostPetWithPhotos.ts", () => ({
  createLostPetWithPhotos,
  MAX_FILES_LOST_PET: 6,
  MAX_REQUEST_SIZE_BYTES_LOST_PET: 6 * 15 * 1024 * 1024 + 2 * 1024 * 1024,
}));

vi.mock("../src/server/auth/clerk.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/auth/clerk.ts")>();

  return { ...actual, resolveAuthFromHeader };
});

vi.mock("../src/server/auth/currentUser.ts", () => ({ requireCurrentUser }));

import { lostPetHandler } from "../src/server/functions/lostPetHandler.ts";
import { resetRateLimiters } from "../src/server/security/rateLimit.ts";

const USER_ID = "8f1f0b18-6b33-4a1e-9b23-7a9f1a0f0f0f";
const PET_ID = "1b7c2d34-5e6f-4a8b-9c0d-1e2f3a4b5c6d";

const context = { error: vi.fn(), invocationId: "test-invocation" } as never;

function lostPetRequest(form: FormData): Request {
  return new Request("http://localhost/api/pets/lost", { method: "POST", body: form });
}

function buildForm(fileCount = 2): FormData {
  const form = new FormData();
  form.append("name", "Michi");
  form.append("description", "Gato negro con collar rojo");

  for (let index = 0; index < fileCount; index += 1) {
    form.append("files", new File([`fake-${index}`], `photo-${index}.png`, { type: "image/png" }));
  }

  return form;
}

beforeEach(() => {
  createLostPetWithPhotos.mockReset();
  resolveAuthFromHeader.mockReset();
  requireCurrentUser.mockReset();
  resetRateLimiters();

  resolveAuthFromHeader.mockResolvedValue({
    userId: "user_test",
    sessionId: "sess_test",
    claims: {},
  });
  requireCurrentUser.mockResolvedValue({
    id: USER_ID,
    email: "ana@example.com",
    name: "Ana",
    lastName: "Perez",
    pets: [],
  });
  createLostPetWithPhotos.mockResolvedValue({
    ok: true,
    status: 201,
    body: {
      pet: { id: PET_ID },
      photos: [],
      skipped: [],
      analysis: {},
    },
  });
});

describe("lost pet Azure handler", () => {
  it("crea la mascota y sube las fotos con el usuario del token", async () => {
    const response = (await lostPetHandler(
      lostPetRequest(buildForm()) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(201);
    expect(createLostPetWithPhotos).toHaveBeenCalledWith({
      pet: {
        name: "Michi",
        description: "Gato negro con collar rojo",
        contact: undefined,
        color: undefined,
        race: undefined,
        status: undefined,
      },
      files: expect.arrayContaining([
        expect.objectContaining({ mimetype: "image/png", buffer: expect.any(Buffer) }),
      ]),
      user: expect.objectContaining({ id: USER_ID, email: "ana@example.com" }),
    });

    const args = createLostPetWithPhotos.mock.calls[0][0] as { files: unknown[] };
    expect(args.files).toHaveLength(2);
  });

  it("responde 422 y propaga el rollback cuando la subida falla", async () => {
    createLostPetWithPhotos.mockResolvedValue({
      ok: false,
      status: 422,
      error: "Ninguna de las fotos parece ser de esta mascota",
      rolledBack: true,
    });

    const response = (await lostPetHandler(
      lostPetRequest(buildForm()) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(422);
    expect(response.jsonBody).toEqual({
      error: "Ninguna de las fotos parece ser de esta mascota",
      rolledBack: true,
    });
  });

  it("propaga el error por foto en la respuesta de error", async () => {
    createLostPetWithPhotos.mockResolvedValue({
      ok: false,
      status: 422,
      error: "Foto 2: No se detectó ningún animal",
      rolledBack: false,
    });

    const response = (await lostPetHandler(
      lostPetRequest(buildForm()) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(422);
    expect(response.jsonBody).toEqual({ error: "Foto 2: No se detectó ningún animal" });
  });

  it("rechaza con 400 sin llamar al servicio cuando no hay imágenes", async () => {
    const response = (await lostPetHandler(
      lostPetRequest(buildForm(0)) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(400);
    expect(createLostPetWithPhotos).not.toHaveBeenCalled();
  });

  it("exige un token válido", async () => {
    resolveAuthFromHeader.mockResolvedValue(null);

    const response = (await lostPetHandler(
      lostPetRequest(buildForm()) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(401);
    expect(createLostPetWithPhotos).not.toHaveBeenCalled();
  });
});
