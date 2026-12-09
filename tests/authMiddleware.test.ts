import type { NextFunction, Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { resolveMock } = vi.hoisted(() => ({ resolveMock: vi.fn() }));

vi.mock("../src/server/auth/clerk.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/server/auth/clerk.ts")>();

  return { ...actual, resolveAuthFromHeader: resolveMock };
});

import { AuthenticationError } from "../src/server/auth/clerk.ts";
import { clerkAuthMiddleware } from "../src/server/express/authMiddleware.ts";

function createRequest(path: string, method = "POST"): Request {
  return {
    method,
    baseUrl: path,
    originalUrl: path,
    headers: { authorization: "Bearer expired-token" },
  } as unknown as Request;
}

function createResponse() {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));

  return { json, status, response: { status } as unknown as Response };
}

beforeEach(() => {
  resolveMock.mockReset();
});

describe("clerkAuthMiddleware", () => {
  it("en /graphql, trata un token expirado como anónimo", async () => {
    resolveMock.mockRejectedValueOnce(new AuthenticationError("expired"));
    const request = createRequest("/graphql");
    const { response, status } = createResponse();
    const next = vi.fn<NextFunction>();

    await clerkAuthMiddleware(request, response, next);

    expect(request.auth).toBeNull();
    expect(next).toHaveBeenCalledWith();
    expect(status).not.toHaveBeenCalled();
  });

  it("en /graphql por GET, también continúa sin token", async () => {
    resolveMock.mockRejectedValueOnce(new AuthenticationError("expired"));
    const request = createRequest("/graphql", "GET");
    const { response, status } = createResponse();
    const next = vi.fn<NextFunction>();

    await clerkAuthMiddleware(request, response, next);

    expect(next).toHaveBeenCalledWith();
    expect(status).not.toHaveBeenCalled();
  });

  it("en /graphql, adjunta la identidad cuando el token es válido", async () => {
    const auth = { userId: "user_123", sessionId: null, claims: {} };
    resolveMock.mockResolvedValueOnce(auth);
    const request = createRequest("/graphql");
    const { response } = createResponse();
    const next = vi.fn<NextFunction>();

    await clerkAuthMiddleware(request, response, next);

    expect(request.auth).toEqual(auth);
    expect(next).toHaveBeenCalledWith();
  });

  it("en /api/upload, sigue respondiendo 401 con token expirado", async () => {
    resolveMock.mockRejectedValueOnce(new AuthenticationError("expired"));
    const request = createRequest("/api/upload");
    const { json, response, status } = createResponse();
    const next = vi.fn<NextFunction>();

    await clerkAuthMiddleware(request, response, next);

    expect(status).toHaveBeenCalledWith(401);
    expect(json).toHaveBeenCalledWith({ error: "Tu sesión expiró, vuelve a iniciar sesión" });
    expect(next).not.toHaveBeenCalled();
  });

  it("delega los errores inesperados al manejador de errores", async () => {
    const failure = new Error("network down");
    resolveMock.mockRejectedValueOnce(failure);
    const request = createRequest("/graphql");
    const { response } = createResponse();
    const next = vi.fn<NextFunction>();

    await clerkAuthMiddleware(request, response, next);

    expect(next).toHaveBeenCalledWith(failure);
  });
});
