import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { updatePetAppearance } = vi.hoisted(() => {
  process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/test";
  return { updatePetAppearance: vi.fn() };
});

vi.mock("../src/server/express/services/petLost.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/express/services/petLost.ts")>();

  return { ...actual, updatePetAppearance };
});

import { petRouter } from "../src/server/express/routes/pets/petRouter.ts";

const ownerId = "33333333-3333-4333-8333-333333333333";
const petId = "22222222-2222-4222-8222-222222222222";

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

async function start(userId: string | null): Promise<{ server: Server; url: string }> {
  const app = express();
  app.use(express.json());
  app.use("/api/pets", fakeUserMiddleware(userId), petRouter);

  const server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, () => resolve(started));
  });
  const { port } = server.address() as AddressInfo;

  return { server, url: `http://localhost:${port}` };
}

async function stop(server: Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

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
  updatePetAppearance.mockReset();
  updatePetAppearance.mockResolvedValue({
    ok: true,
    pet: { id: petId, race: "Beagle", color: "tricolor" },
  });
});

describe("petRouter", () => {
  it("actualiza raza y color usando el usuario del token", async () => {
    const response = await fetch(`${baseUrl}/api/pets/finishcreation/${petId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ race: "Beagle", color: "tricolor" }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      pet: { id: petId, race: "Beagle", color: "tricolor" },
    });
    expect(updatePetAppearance).toHaveBeenCalledWith(
      petId,
      { race: "Beagle", color: "tricolor" },
      expect.objectContaining({ id: ownerId }),
    );
  });

  it("rechaza un id que no es UUID sin llamar al servicio", async () => {
    const response = await fetch(`${baseUrl}/api/pets/finishcreation/1`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ race: "Beagle" }),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "El id de mascota no es válido" });
    expect(updatePetAppearance).not.toHaveBeenCalled();
  });

  it("propaga 404 cuando la mascota no existe", async () => {
    updatePetAppearance.mockResolvedValue({
      ok: false,
      status: 404,
      error: "La mascota no existe",
    });

    const response = await fetch(`${baseUrl}/api/pets/finishcreation/${petId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ race: "Beagle" }),
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "La mascota no existe" });
  });

  it("propaga 403 cuando la mascota es de otro usuario", async () => {
    updatePetAppearance.mockResolvedValue({
      ok: false,
      status: 403,
      error: "La mascota no pertenece al usuario",
    });

    const response = await fetch(`${baseUrl}/api/pets/finishcreation/${petId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ race: "Beagle" }),
    });

    expect(response.status).toBe(403);
  });

  it("incluye validationErrors cuando el servicio rechaza el cuerpo", async () => {
    updatePetAppearance.mockResolvedValue({
      ok: false,
      status: 400,
      error: "Error de validación en los datos enviados",
      fieldErrors: { race: ["Invalid input"] },
    });

    const response = await fetch(`${baseUrl}/api/pets/finishcreation/${petId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ race: 42 }),
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "Error de validación en los datos enviados",
      validationErrors: { race: ["Invalid input"] },
    });
  });

  it("responde 401 cuando no hay usuario en la request", async () => {
    const anonymous = await start(null);

    try {
      const response = await fetch(`${anonymous.url}/api/pets/finishcreation/${petId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ race: "Beagle" }),
      });

      expect(response.status).toBe(401);
      expect(updatePetAppearance).not.toHaveBeenCalled();
    } finally {
      await stop(anonymous.server);
    }
  });
});
