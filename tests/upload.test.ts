import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { HttpResponseInit } from "@azure/functions";
import { GraphQLError } from "graphql";
import express from "express";
import sharp from "sharp";
import { createServer } from "node:http";

const {
  put,
  remove,
  createPhotoLostPet,
  maxSimilarityWithPetPhotos,
  findPhotoOfUserPet,
  replacePhotoLostPet,
  deletePhotoLostPet,
  resolveAuthFromHeader,
  requireCurrentUser,
} = vi.hoisted(() => {
  process.env.S3_BUCKET = "test-bucket";
  process.env.S3_ACCESS_KEY_ID = "test-access-key";
  process.env.S3_SECRET_ACCESS_KEY = "test-secret-key";
  process.env.S3_ENDPOINT = "https://t3.storage.dev";
  process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/test";
  process.env.RATE_LIMIT_UPLOAD_PER_MINUTE = "1000";
  process.env.RATE_LIMIT_GRAPHQL_PER_SECOND = "1000";
  process.env.RATE_LIMIT_GRAPHQL_PER_MINUTE = "1000";

  return {
    put: vi.fn(),
    remove: vi.fn(),
    createPhotoLostPet: vi.fn(),
    maxSimilarityWithPetPhotos: vi.fn(),
    findPhotoOfUserPet: vi.fn(),
    replacePhotoLostPet: vi.fn(),
    deletePhotoLostPet: vi.fn(),
    resolveAuthFromHeader: vi.fn(),
    requireCurrentUser: vi.fn(),
  };
});

vi.mock("@tigrisdata/storage", () => ({ put, remove }));
vi.mock("../src/server/express/services/photoPetLost.ts", () => ({
  createPhotoLostPet,
  maxSimilarityWithPetPhotos,
  findPhotoOfUserPet,
  replacePhotoLostPet,
  deletePhotoLostPet,
}));
vi.mock("../src/server/auth/clerk.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/auth/clerk.ts")>();
  return { ...actual, resolveAuthFromHeader };
});
vi.mock("../src/server/auth/currentUser.ts", () => ({ requireCurrentUser }));
const { analizarFoto, analizarFotos } = vi.hoisted(() => ({
  analizarFoto: vi.fn(),
  analizarFotos: vi.fn(),
}));
vi.mock("../src/server/express/services/analisys.ts", () => ({
  analizarFoto,
  analizarFotos,
  UMBRAL_MISMO_ANIMAL: 0.5,
}));

import {
  MAX_FILE_SIZE_BYTES,
  prepareImagesUpload,
} from "../src/server/express/uploads/imageUpload.ts";
import { uploadHandler } from "../src/server/functions/uploadHandler.ts";
import { uploadMultipleHandler } from "../src/server/functions/uploadMultipleHandler.ts";
import { uploadRouter } from "../src/server/express/uploads/uploadRouter.ts";
import { resetRateLimiters } from "../src/server/security/rateLimit.ts";

type UploadResponse = {
  filename: string;
  key: string;
  url: string;
  size: number;
  mimetype: string;
  error?: string;
};

// A real 1x1 PNG: `sharp` decodes the sanitized upload, so a signature-only
// buffer is no longer enough for the tests.
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const HEIC_BYTES = readFileSync(new URL("./fixtures/sample.heic", import.meta.url));
const USER_ID = "8f1f0b18-6b33-4a1e-9b23-7a9f1a0f0f0f";
const PET_ID = "1b7c2d34-5e6f-4a8b-9c0d-1e2f3a4b5c6d";

const context = { error: vi.fn() } as never;

async function jpegWithExif(): Promise<Buffer> {
  return sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .jpeg()
    .withExif({ IFD0: { Make: "TestPhone", Model: "TestModel" } })
    .toBuffer();
}

function uploadRequest(file?: File): Request {
  const form = new FormData();
  if (file) {
    form.append("file", file);
  }

  const request = new Request(`http://localhost/api/upload/${PET_ID}/single`, {
    method: "POST",
    body: form,
  });

  return Object.assign(request, { params: { idPet: PET_ID } });
}

async function startStandaloneUploadServer(): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const app = express();
  // El router asume lo que deja `requireUserMiddleware`: la fila local en `user`.
  app.use(
    "/api/upload",
    (request: express.Request, _response: express.Response, next: express.NextFunction) => {
      request.auth = { userId: "user_test", sessionId: null, claims: {} };
      request.user = {
        id: USER_ID,
        email: "ana@example.com",
        name: "Ana",
        lastName: "Perez",
      } as express.Request["user"];
      next();
    },
    uploadRouter,
  );
  const server = createServer(app);

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("No se pudo obtener el puerto del servidor de prueba");
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}/api/upload`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      }),
  };
}

beforeEach(() => {
  put.mockReset();
  remove.mockReset();
  createPhotoLostPet.mockReset();
  maxSimilarityWithPetPhotos.mockReset();
  findPhotoOfUserPet.mockReset();
  replacePhotoLostPet.mockReset();
  deletePhotoLostPet.mockReset();
  analizarFoto.mockReset();
  analizarFotos.mockReset();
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
  maxSimilarityWithPetPhotos.mockResolvedValue(null);
  createPhotoLostPet.mockResolvedValue({
    ok: true,
    photo: { id: "photo-id", petId: PET_ID, key: "photo-key", url: "https://photo" },
  });
  analizarFoto.mockResolvedValue({
    esAnimal: true,
    tipo: "perro",
    confianzaTipo: 0.9,
    cantidadAnimales: 1,
    raza: "labrador retriever",
    razasProbables: [],
    color: "negro",
    confianzaColor: 0.8,
    embedding: Array.from({ length: 768 }, () => 0.1),
  });
  analizarFotos.mockResolvedValue({
    esAnimal: true,
    tipo: "perro",
    confianzaTipo: 0.9,
    fotosAnalizadas: 2,
    fotosDescartadas: [],
    raza: "labrador retriever",
    razasProbables: [],
    color: "negro",
    confianzaColor: 0.8,
    porFoto: [
      { indice: 0, tipo: "perro", confianzaTipo: 0.9, cantidadAnimales: 1, colorTop: "negro" },
      { indice: 1, tipo: "perro", confianzaTipo: 0.9, cantidadAnimales: 1, colorTop: "negro" },
    ],
    embeddings: [
      { indice: 0, embedding: Array.from({ length: 768 }, () => 0.1) },
      { indice: 1, embedding: Array.from({ length: 768 }, () => 0.1) },
    ],
  });
  put.mockImplementation(async (key: string, body: Buffer, options?: { contentType?: string }) => ({
    data: {
      path: key,
      url: `https://test-bucket.t3.storage.dev/${key}`,
      size: body.length,
      contentType: options?.contentType,
    },
  }));
});

describe("upload handler", () => {
  it("rechaza el upload sin token de autenticación", async () => {
    resolveAuthFromHeader.mockResolvedValueOnce(null);
    const file = new File([PNG_BYTES], "mascota.png", { type: "image/png" });

    const response = (await uploadHandler(
      uploadRequest(file) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(401);
    expect(put).not.toHaveBeenCalled();
  });

  it("rechaza con 401 cuando no se puede aprovisionar el usuario", async () => {
    requireCurrentUser.mockRejectedValueOnce(
      new GraphQLError("Debes iniciar sesión para realizar esta acción", {
        extensions: { code: "UNAUTHENTICATED" },
      }),
    );
    const file = new File([PNG_BYTES], "mascota.png", { type: "image/png" });

    const response = (await uploadHandler(
      uploadRequest(file) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(401);
    expect(put).not.toHaveBeenCalled();
  });

  it("usa el id del usuario del token, no un id de la ruta", async () => {
    const file = new File([PNG_BYTES], "mascota.png", { type: "image/png" });

    await uploadHandler(uploadRequest(file) as never, context);

    expect(createPhotoLostPet).toHaveBeenCalledWith(expect.objectContaining({ idUser: USER_ID }));
  });

  it("sube una imagen válida a Tigris y devuelve sus metadatos", async () => {
    const file = new File([PNG_BYTES], "mascota.png", { type: "image/png" });

    const response = (await uploadHandler(
      uploadRequest(file) as never,
      context,
    )) as HttpResponseInit;
    const body = response.jsonBody as UploadResponse;

    expect(requireCurrentUser).toHaveBeenCalledWith({
      db: expect.anything(),
      auth: expect.objectContaining({ userId: "user_test" }),
    });
    expect(response.status).toBe(201);
    expect(body.filename).toMatch(/^\d{4}-\d{2}-\d{2}_[0-9a-f-]{36}\.png$/);
    expect(body.key).toBe(`uploads/${USER_ID}/${PET_ID}/${body.filename}`);
    expect(body.url).toBe(
      `https://test-bucket.t3.storage.dev/uploads/${USER_ID}/${PET_ID}/${body.filename}`,
    );
    expect(body.size).toBeGreaterThan(0);
    expect(body.mimetype).toBe("image/png");

    expect(put).toHaveBeenCalledTimes(1);
    const [key, uploadedBuffer, options] = put.mock.calls[0] ?? [];
    expect(body.size).toBe((uploadedBuffer as Buffer).length);
    expect(key).toBe(`uploads/${USER_ID}/${PET_ID}/${body.filename}`);
    expect(createPhotoLostPet).toHaveBeenCalledWith({
      key: `uploads/${USER_ID}/${PET_ID}/${body.filename}`,
      url: `https://test-bucket.t3.storage.dev/uploads/${USER_ID}/${PET_ID}/${body.filename}`,
      petId: PET_ID,
      idUser: USER_ID,
      embedding: Array.from({ length: 768 }, () => 0.1),
    });
    expect(Buffer.isBuffer(uploadedBuffer)).toBe(true);
    expect(options).toMatchObject({
      access: "public",
      contentType: "image/png",
      config: {
        bucket: "test-bucket",
        accessKeyId: "test-access-key",
        secretAccessKey: "test-secret-key",
        endpoint: "https://t3.storage.dev",
      },
    });
    expect(analizarFoto).toHaveBeenCalledWith(expect.any(Blob), { conEmbedding: true });
  });

  it("sube varias imágenes desde el handler de Azure", async () => {
    const form = new FormData();
    form.append("files", new File([PNG_BYTES], "uno.png", { type: "image/png" }));
    form.append("files", new File([PNG_BYTES], "dos.png", { type: "image/png" }));
    const request = Object.assign(
      new Request(`http://localhost/api/upload/${PET_ID}/multiple`, {
        method: "POST",
        body: form,
      }),
      { params: { idPet: PET_ID } },
    );

    const response = (await uploadMultipleHandler(request as never, context)) as HttpResponseInit;

    expect(response.status).toBe(201);
    expect(put).toHaveBeenCalledTimes(2);
  });

  it("devuelve en el error las fotos descartadas con su posición", async () => {
    analizarFotos.mockResolvedValueOnce({
      esAnimal: true,
      tipo: "perro",
      confianzaTipo: 0.9,
      fotosAnalizadas: 3,
      fotosDescartadas: [
        { indice: 0, motivo: "No se detectó ningún animal" },
        {
          indice: 2,
          motivo: "No parece ser el mismo animal que las demás fotos",
          similitud: 0.21,
        },
      ],
      porFoto: [],
    });

    const result = await prepareImagesUpload({
      files: [
        { buffer: PNG_BYTES, mimetype: "image/png" },
        { buffer: PNG_BYTES, mimetype: "image/png" },
        { buffer: PNG_BYTES, mimetype: "image/png" },
      ],
      idUser: USER_ID,
      idPet: PET_ID,
      checkExistingPhotos: false,
    });

    expect(result).toEqual({
      ok: false,
      status: 422,
      error:
        "Foto 1: No se detectó ningún animal\n" +
        "Foto 3: No parece ser el mismo animal que las demás fotos",
    });
    expect(put).not.toHaveBeenCalled();
    expect(createPhotoLostPet).not.toHaveBeenCalled();
  });

  it("responde 422 con el error por foto descartada sin propiedad skipped", async () => {
    analizarFotos.mockResolvedValueOnce({
      esAnimal: true,
      tipo: "perro",
      confianzaTipo: 0.9,
      fotosAnalizadas: 2,
      fotosDescartadas: [{ indice: 1, motivo: "No se detectó ningún animal" }],
      porFoto: [],
    });

    const form = new FormData();
    form.append("files", new File([PNG_BYTES], "uno.png", { type: "image/png" }));
    form.append("files", new File([PNG_BYTES], "dos.png", { type: "image/png" }));
    const request = Object.assign(
      new Request(`http://localhost/api/upload/${PET_ID}/multiple`, {
        method: "POST",
        body: form,
      }),
      { params: { idPet: PET_ID } },
    );

    const response = (await uploadMultipleHandler(request as never, context)) as HttpResponseInit;

    expect(response.status).toBe(422);
    expect(response.jsonBody).toEqual({ error: "Foto 2: No se detectó ningún animal" });
    expect(put).not.toHaveBeenCalled();
  });

  it("prepara y sube fotos sin tocar la base de datos ni comparar con fotos previas", async () => {
    const result = await prepareImagesUpload({
      files: [
        { buffer: PNG_BYTES, mimetype: "image/png" },
        { buffer: PNG_BYTES, mimetype: "image/png" },
      ],
      idUser: USER_ID,
      idPet: PET_ID,
      checkExistingPhotos: false,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.body.photos).toHaveLength(2);
      expect(result.body.photos[0]).toMatchObject({
        index: 0,
        mimetype: "image/png",
        embedding: Array.from({ length: 768 }, () => 0.1),
      });
      expect(result.body.photos[0].key).toMatch(
        new RegExp(`^uploads/${USER_ID}/${PET_ID}/\\d{4}-\\d{2}-\\d{2}_[0-9a-f-]{36}\\.png$`),
      );
    }
    expect(put).toHaveBeenCalledTimes(2);
    expect(createPhotoLostPet).not.toHaveBeenCalled();
    expect(maxSimilarityWithPetPhotos).not.toHaveBeenCalled();
  });

  it("elimina el EXIF antes de subir la imagen", async () => {
    const input = await jpegWithExif();
    expect((await sharp(input).metadata()).exif).toBeDefined();

    const file = new File([input], "mascota.jpg", { type: "image/jpeg" });
    const response = (await uploadHandler(
      uploadRequest(file) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(201);

    const [, uploaded] = put.mock.calls[0] ?? [];
    const stored = await sharp(uploaded as Buffer).metadata();

    expect(stored.format).toBe("jpeg");
    expect(stored.exif).toBeUndefined();
  });

  it("sube una imagen HEIC convirtiéndola a JPEG sin metadatos", async () => {
    const file = new File([HEIC_BYTES], "mascota.heic", { type: "image/heic" });

    const response = (await uploadHandler(
      uploadRequest(file) as never,
      context,
    )) as HttpResponseInit;
    const body = response.jsonBody as UploadResponse;

    expect(response.status).toBe(201);
    expect(body.filename).toMatch(/^\d{4}-\d{2}-\d{2}_[0-9a-f-]{36}\.jpg$/);
    expect(body.mimetype).toBe("image/jpeg");
    expect(body.key).toBe(`uploads/${USER_ID}/${PET_ID}/${body.filename}`);
    expect(put).toHaveBeenCalledTimes(1);

    const [, uploadedBuffer, options] = put.mock.calls[0] ?? [];
    expect(Buffer.isBuffer(uploadedBuffer)).toBe(true);
    const stored = await sharp(uploadedBuffer as Buffer).metadata();
    expect(stored.format).toBe("jpeg");
    expect(stored.exif).toBeUndefined();
    expect(options).toMatchObject({
      access: "public",
      contentType: "image/jpeg",
    });
    expect(analizarFoto).toHaveBeenCalledWith(expect.any(Blob), { conEmbedding: true });
  });

  it("sube una imagen válida por el servidor standalone", async () => {
    const standalone = await startStandaloneUploadServer();

    try {
      const form = new FormData();
      form.append("file", new File([PNG_BYTES], "mascota.png", { type: "image/png" }));

      const response = await fetch(`${standalone.baseUrl}/${PET_ID}/single`, {
        method: "POST",
        body: form,
      });
      const body = (await response.json()) as UploadResponse;

      expect(response.status).toBe(201);
      expect(body.filename).toMatch(/^\d{4}-\d{2}-\d{2}_[0-9a-f-]{36}\.png$/);
      expect(body.key).toBe(`uploads/${USER_ID}/${PET_ID}/${body.filename}`);
      expect(body.url).toBe(
        `https://test-bucket.t3.storage.dev/uploads/${USER_ID}/${PET_ID}/${body.filename}`,
      );
      expect(put).toHaveBeenCalledTimes(1);
      expect(createPhotoLostPet).toHaveBeenCalledWith({
        key: `uploads/${USER_ID}/${PET_ID}/${body.filename}`,
        url: `https://test-bucket.t3.storage.dev/uploads/${USER_ID}/${PET_ID}/${body.filename}`,
        petId: PET_ID,
        idUser: USER_ID,
        embedding: Array.from({ length: 768 }, () => 0.1),
      });
    } finally {
      await standalone.close();
    }
  });

  it("elimina el objeto si la mascota no pertenece al usuario", async () => {
    createPhotoLostPet.mockResolvedValueOnce({
      ok: false,
      status: 400,
      error: "La mascota no pertenece al usuario",
    });
    const file = new File([PNG_BYTES], "mascota.png", { type: "image/png" });

    const response = (await uploadHandler(
      uploadRequest(file) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(400);
    expect((response.jsonBody as UploadResponse).error).toMatch(/no pertenece/i);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("responde 500 y elimina el objeto si falla la persistencia", async () => {
    createPhotoLostPet.mockRejectedValueOnce(new Error("db caída"));
    const file = new File([PNG_BYTES], "mascota.png", { type: "image/png" });

    const response = (await uploadHandler(
      uploadRequest(file) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(500);
    expect((response.jsonBody as UploadResponse).error).toBe("No se pudo guardar el archivo");
    expect(JSON.stringify(response.jsonBody)).not.toContain("db caída");
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("rechaza un id de mascota inválido en el handler de Azure", async () => {
    const form = new FormData();
    form.append("file", new File([PNG_BYTES], "mascota.png", { type: "image/png" }));
    const request = Object.assign(
      new Request(`http://localhost/api/upload/123/single`, { method: "POST", body: form }),
      { params: { idPet: "123" } },
    );

    const response = (await uploadHandler(request as never, context)) as HttpResponseInit;

    expect(response.status).toBe(400);
    expect((response.jsonBody as UploadResponse).error).toMatch(/id de mascota/i);
    expect(put).not.toHaveBeenCalled();
  });

  it("rechaza un id de mascota inválido en el servidor standalone", async () => {
    const standalone = await startStandaloneUploadServer();

    try {
      const form = new FormData();
      form.append("file", new File([PNG_BYTES], "mascota.png", { type: "image/png" }));

      const response = await fetch(`${standalone.baseUrl}/123/single`, {
        method: "POST",
        body: form,
      });

      expect(response.status).toBe(400);
      expect(((await response.json()) as UploadResponse).error).toMatch(/id de mascota/i);
      expect(put).not.toHaveBeenCalled();
    } finally {
      await standalone.close();
    }
  });

  it("rechaza archivos que no son imágenes sin subirlos", async () => {
    const file = new File([new TextEncoder().encode("no soy una imagen")], "nota.txt", {
      type: "text/plain",
    });

    const response = (await uploadHandler(
      uploadRequest(file) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(400);
    expect((response.jsonBody as UploadResponse).error).toMatch(/imágenes/i);
    expect(put).not.toHaveBeenCalled();
  });

  it("rechaza archivos cuyo contenido no coincide con el tipo declarado", async () => {
    const file = new File([new TextEncoder().encode("contenido falso")], "falsa.png", {
      type: "image/png",
    });

    const response = (await uploadHandler(
      uploadRequest(file) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(400);
    expect((response.jsonBody as UploadResponse).error).toMatch(/imagen válida/i);
    expect(put).not.toHaveBeenCalled();
  });

  it("rechaza archivos mayores a 15 MB sin subirlos", async () => {
    const file = new File([new Uint8Array(MAX_FILE_SIZE_BYTES + 1)], "grande.png", {
      type: "image/png",
    });

    const response = (await uploadHandler(
      uploadRequest(file) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(400);
    expect((response.jsonBody as UploadResponse).error).toMatch(/15 MB/);
    expect(put).not.toHaveBeenCalled();
  });

  it("rechaza solicitudes sin archivo", async () => {
    const response = (await uploadHandler(uploadRequest() as never, context)) as HttpResponseInit;

    expect(response.status).toBe(400);
    expect((response.jsonBody as UploadResponse).error).toMatch(/campo "file"/);
    expect(put).not.toHaveBeenCalled();
  });

  it("responde 500 sin exponer detalles si Tigris falla", async () => {
    put.mockResolvedValueOnce({ error: new Error("fallo interno del bucket") });
    const file = new File([PNG_BYTES], "mascota.png", { type: "image/png" });

    const response = (await uploadHandler(
      uploadRequest(file) as never,
      context,
    )) as HttpResponseInit;

    expect(response.status).toBe(500);
    expect((response.jsonBody as UploadResponse).error).toBe("No se pudo guardar el archivo");
    expect(JSON.stringify(response.jsonBody)).not.toContain("fallo interno");
  });
});
