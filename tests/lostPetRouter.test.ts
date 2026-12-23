import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { createLostPetWithPhotos } = vi.hoisted(() => {
  process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/test";
  return { createLostPetWithPhotos: vi.fn() };
});

vi.mock(
  "../src/server/express/routes/lostPets/createLostPetWithPhotos.ts",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../src/server/express/routes/lostPets/createLostPetWithPhotos.ts")
      >();

    return { ...actual, createLostPetWithPhotos };
  },
);

import { lostPetRouter } from "../src/server/express/routes/lostPets/lostPetRouter.ts";

const ownerId = "33333333-3333-4333-8333-333333333333";

// Simula lo que hace `requireUserMiddleware`: deja la fila local en la request.
function fakeUserMiddleware(id: string | null) {
  return (request: Request, _response: Response, next: NextFunction): void => {
    request.auth = { userId: "user_test", sessionId: null, claims: {} };
    request.user = id
      ? ({ id, email: "ana@example.com", name: "Ana", lastName: "Perez" } as Request["user"])
      : null;
    next();
  };
}

function buildForm(fields: Record<string, string>, fileCount = 1): FormData {
  const form = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    form.append(key, value);
  }

  for (let index = 0; index < fileCount; index += 1) {
    form.append("files", new Blob(["fake-image"], { type: "image/png" }), `photo-${index}.png`);
  }

  return form;
}

async function start(userId: string | null): Promise<{ server: Server; url: string }> {
  const app = express();
  app.use("/api/pets", fakeUserMiddleware(userId), lostPetRouter);

  const server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, () => resolve(started));
  });
  const { port } = server.address() as AddressInfo;

  return { server, url: `http://localhost:${port}` };
}

async function stop(server: Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

const fields = {
  name: "Michi",
  description: "Gato negro con collar rojo",
  status: "LOST",
};

let ownServer: Server;
let baseUrl: string;

beforeAll(async () => {
  const started = await start(ownerId);
  ownServer = started.server;
  baseUrl = started.url;
});

afterAll(async () => {
  await stop(ownServer);
});

beforeEach(() => {
  createLostPetWithPhotos.mockReset();
  createLostPetWithPhotos.mockResolvedValue({
    ok: true,
    status: 201,
    body: {
      pet: { id: "22222222-2222-4222-8222-222222222222" },
      photos: [],
      skipped: [],
      analysis: {},
    },
  });
});

describe("lostPetRouter", () => {
  it("crea la mascota y sube las fotos usando el usuario del token", async () => {
    const response = await fetch(`${baseUrl}/api/pets/lost`, {
      method: "POST",
      body: buildForm(fields, 2),
    });

    expect(response.status).toBe(201);
    expect(createLostPetWithPhotos).toHaveBeenCalledWith({
      pet: {
        name: "Michi",
        description: "Gato negro con collar rojo",
        contact: undefined,
        color: undefined,
        race: undefined,
        status: "LOST",
      },
      files: expect.arrayContaining([
        expect.objectContaining({ mimetype: "image/png", buffer: expect.any(Buffer) }),
      ]),
      user: expect.objectContaining({ id: ownerId, email: "ana@example.com" }),
    });

    const args = createLostPetWithPhotos.mock.calls[0][0] as { files: unknown[] };
    expect(args.files).toHaveLength(2);
  });

  it("responde 400 sin crear nada cuando no hay imágenes", async () => {
    const response = await fetch(`${baseUrl}/api/pets/lost`, {
      method: "POST",
      body: buildForm(fields, 0),
    });

    expect(response.status).toBe(400);
    expect(createLostPetWithPhotos).not.toHaveBeenCalled();
  });

  it("responde 400 cuando se envían más imágenes de las permitidas", async () => {
    const response = await fetch(`${baseUrl}/api/pets/lost`, {
      method: "POST",
      body: buildForm(fields, 7),
    });

    expect(response.status).toBe(400);
    expect(createLostPetWithPhotos).not.toHaveBeenCalled();
  });

  it("propaga el rollback y los errores de validación del servicio", async () => {
    createLostPetWithPhotos.mockResolvedValue({
      ok: false,
      status: 400,
      error: "Error de validación en los datos enviados",
      fieldErrors: { name: ["Too small"] },
      rolledBack: true,
    });

    const response = await fetch(`${baseUrl}/api/pets/lost`, {
      method: "POST",
      body: buildForm(fields),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "Error de validación en los datos enviados",
      validationErrors: { name: ["Too small"] },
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

    const response = await fetch(`${baseUrl}/api/pets/lost`, {
      method: "POST",
      body: buildForm(fields, 2),
    });

    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toEqual({
      error: "Foto 2: No se detectó ningún animal",
    });
  });

  it("responde 401 cuando no hay usuario en la request", async () => {
    const anonymous = await start(null);

    try {
      const response = await fetch(`${anonymous.url}/api/pets/lost`, {
        method: "POST",
        body: buildForm(fields),
      });

      expect(response.status).toBe(401);
      expect(createLostPetWithPhotos).not.toHaveBeenCalled();
    } finally {
      await stop(anonymous.server);
    }
  });
});
