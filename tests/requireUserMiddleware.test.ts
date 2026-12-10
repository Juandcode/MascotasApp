import type { NextFunction, Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireCurrentUserMock, prismaMock } = vi.hoisted(() => ({
  requireCurrentUserMock: vi.fn(),
  prismaMock: { user: {} },
}));

vi.mock("../src/server/auth/currentUser.ts", () => ({
  requireCurrentUser: requireCurrentUserMock,
}));

vi.mock("../src/server/infrastructure/prisma.ts", () => ({ prisma: prismaMock }));

import { GraphQLError } from "graphql";
import { requireUserMiddleware } from "../src/server/express/requireUserMiddleware.ts";

const auth = { userId: "user_123", sessionId: null, claims: {} };
const user = { id: "uuid", email: "ana@example.com", name: "Ana", lastName: "Perez" };

function createRequest(): Request {
  return {
    method: "POST",
    originalUrl: "/api/upload/uuid/uuid",
    headers: {},
    auth,
    user: null,
  } as unknown as Request;
}

function createResponse() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));

  return { json, status, response: { status } as unknown as Response };
}

beforeEach(() => {
  requireCurrentUserMock.mockReset();
});

describe("requireUserMiddleware", () => {
  it("aprovisiona el usuario y lo deja en request.user", async () => {
    requireCurrentUserMock.mockResolvedValueOnce(user);
    const request = createRequest();
    const { response } = createResponse();
    const next = vi.fn<NextFunction>();

    await requireUserMiddleware(request, response, next);

    expect(requireCurrentUserMock).toHaveBeenCalledWith({ db: prismaMock, auth });
    expect(request.user).toEqual(user);
    expect(next).toHaveBeenCalledWith();
  });

  it("traduce el estado de un GraphQLError (perfil incompleto)", async () => {
    requireCurrentUserMock.mockRejectedValueOnce(
      new GraphQLError("La cuenta no tiene un correo electrónico verificado", {
        extensions: { code: "ACCOUNT_INCOMPLETE", http: { status: 422 } },
      }),
    );
    const request = createRequest();
    const { json, status, response } = createResponse();
    const next = vi.fn<NextFunction>();

    await requireUserMiddleware(request, response, next);

    expect(status).toHaveBeenCalledWith(422);
    expect(json).toHaveBeenCalledWith({
      error: "La cuenta no tiene un correo electrónico verificado",
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("responde 401 cuando falta la identidad", async () => {
    requireCurrentUserMock.mockRejectedValueOnce(
      new GraphQLError("Debes iniciar sesión para realizar esta acción", {
        extensions: { code: "UNAUTHENTICATED" },
      }),
    );
    const request = createRequest();
    const { status, response } = createResponse();
    const next = vi.fn<NextFunction>();

    await requireUserMiddleware(request, response, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("delega los errores que no son de GraphQL", async () => {
    const failure = new Error("database down");
    requireCurrentUserMock.mockRejectedValueOnce(failure);
    const request = createRequest();
    const { response } = createResponse();
    const next = vi.fn<NextFunction>();

    await requireUserMiddleware(request, response, next);

    expect(next).toHaveBeenCalledWith(failure);
  });
});
