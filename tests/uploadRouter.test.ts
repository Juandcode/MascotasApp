import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { uploadRouter } from "../src/server/express/uploads/uploadRouter.ts";

const strangerId = "11111111-1111-4111-8111-111111111111";
const ownerId = "33333333-3333-4333-8333-333333333333";
const petId = "22222222-2222-4222-8222-222222222222";

// Simula lo que hace requireUserMiddleware: deja el usuario local en la request.
function fakeUserMiddleware(id: string | null) {
  return (request: Request, _response: Response, next: NextFunction): void => {
    request.auth = { userId: "user_test", sessionId: null, claims: {} };
    request.user = id
      ? ({ id, email: "ana@example.com", name: "Ana", lastName: "Perez" } as Request["user"])
      : null;
    next();
  };
}

function buildForm(field: string): FormData {
  const form = new FormData();
  form.append(field, new Blob(["fake-image"], { type: "image/jpeg" }), "photo.jpg");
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

describe("uploadRouter ownership check", () => {
  it("responde 403 cuando el idUser no es el usuario del token", async () => {
    const response = await fetch(`${baseUrl}/api/upload/${strangerId}/${petId}`, {
      method: "POST",
      body: buildForm("file"),
    });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: "No puedes subir fotos para otro usuario",
    });
  });

  it("responde 403 en la ruta multiple", async () => {
    const response = await fetch(`${baseUrl}/api/upload/${strangerId}/${petId}/multiple`, {
      method: "POST",
      body: buildForm("files"),
    });

    expect(response.status).toBe(403);
  });

  it("responde 401 cuando la request no tiene usuario", async () => {
    const anonymous = await start(null);

    try {
      const response = await fetch(`${anonymous.url}/api/upload/${strangerId}/${petId}`, {
        method: "POST",
        body: buildForm("file"),
      });

      expect(response.status).toBe(401);
    } finally {
      await stop(anonymous.server);
    }
  });
});
