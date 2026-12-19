import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { processImageUpload, processImagesUpload } = vi.hoisted(() => ({
  processImageUpload: vi.fn(),
  processImagesUpload: vi.fn(),
}));

vi.mock("../src/server/express/uploads/imageUpload.ts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/server/express/uploads/imageUpload.ts")>();

  return { ...actual, processImageUpload, processImagesUpload };
});

import { uploadRouter } from "../src/server/express/uploads/uploadRouter.ts";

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

function buildForm(field: string, count = 1): FormData {
  const form = new FormData();
  for (let index = 0; index < count; index += 1) {
    form.append(field, new Blob(["fake-image"], { type: "image/png" }), `photo-${index}.png`);
  }
  return form;
}

async function start(userId: string | null): Promise<{ server: Server; url: string }> {
  const app = express();
  app.use("/api/upload", fakeUserMiddleware(userId), uploadRouter);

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
  processImageUpload.mockReset();
  processImagesUpload.mockReset();
  processImageUpload.mockResolvedValue({ ok: true, status: 201, body: { id: "photo" } });
  processImagesUpload.mockResolvedValue({ ok: true, status: 201, body: { photos: [] } });
});

describe("uploadRouter", () => {
  it("sube una foto usando el usuario del token", async () => {
    const response = await fetch(`${baseUrl}/api/upload/${petId}/single`, {
      method: "POST",
      body: buildForm("file"),
    });

    expect(response.status).toBe(201);
    expect(processImageUpload).toHaveBeenCalledWith(
      expect.objectContaining({ idUser: ownerId, idPet: petId }),
    );
  });

  it("sube varias fotos usando el usuario del token", async () => {
    const response = await fetch(`${baseUrl}/api/upload/${petId}/multiple`, {
      method: "POST",
      body: buildForm("files", 2),
    });

    expect(response.status).toBe(201);
    expect(processImagesUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        idUser: ownerId,
        idPet: petId,
        files: expect.arrayContaining([expect.objectContaining({ mimetype: "image/png" })]),
      }),
    );
  });

  it("responde 400 cuando el id de mascota no es UUID", async () => {
    const response = await fetch(`${baseUrl}/api/upload/123/single`, {
      method: "POST",
      body: buildForm("file"),
    });

    expect(response.status).toBe(400);
    expect(processImageUpload).not.toHaveBeenCalled();
  });

  it("responde 401 cuando no hay usuario en la request", async () => {
    const anonymous = await start(null);

    try {
      const single = await fetch(`${anonymous.url}/api/upload/${petId}/single`, {
        method: "POST",
        body: buildForm("file"),
      });
      const multiple = await fetch(`${anonymous.url}/api/upload/${petId}/multiple`, {
        method: "POST",
        body: buildForm("files"),
      });

      expect(single.status).toBe(401);
      expect(multiple.status).toBe(401);
    } finally {
      await stop(anonymous.server);
    }
  });
});
