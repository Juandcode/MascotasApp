import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TokenVerificationError, TokenVerificationErrorReason } from "@clerk/backend/errors";

const { verifyTokenMock } = vi.hoisted(() => ({ verifyTokenMock: vi.fn() }));

vi.mock("@clerk/backend", () => ({ verifyToken: verifyTokenMock }));

import {
  AuthenticationError,
  extractBearerToken,
  resolveAuthFromHeader,
  resolveOptionalAuthFromHeader,
  verifyClerkToken,
} from "../src/server/auth/clerk.ts";

const originalSecret = process.env.CLERK_SECRET_KEY;
const originalParties = process.env.CLERK_AUTHORIZED_PARTIES;

beforeEach(() => {
  verifyTokenMock.mockReset();
  process.env.CLERK_SECRET_KEY = "sk_test_unit";
  delete process.env.CLERK_AUTHORIZED_PARTIES;
});

afterEach(() => {
  if (originalSecret === undefined) {
    delete process.env.CLERK_SECRET_KEY;
  } else {
    process.env.CLERK_SECRET_KEY = originalSecret;
  }

  if (originalParties === undefined) {
    delete process.env.CLERK_AUTHORIZED_PARTIES;
  } else {
    process.env.CLERK_AUTHORIZED_PARTIES = originalParties;
  }
});

describe("extractBearerToken", () => {
  it("extrae el token de un header Bearer", () => {
    expect(extractBearerToken("Bearer abc.def.ghi")).toBe("abc.def.ghi");
    expect(extractBearerToken("bearer   abc")).toBe("abc");
  });

  it("devuelve null cuando no hay header", () => {
    expect(extractBearerToken(undefined)).toBeNull();
    expect(extractBearerToken(null)).toBeNull();
    expect(extractBearerToken("   ")).toBeNull();
  });

  it("rechaza un esquema distinto de Bearer", () => {
    expect(() => extractBearerToken("Basic abc")).toThrow(AuthenticationError);
  });
});

describe("resolveAuthFromHeader", () => {
  it("devuelve null para peticiones anónimas", async () => {
    await expect(resolveAuthFromHeader(undefined)).resolves.toBeNull();
    expect(verifyTokenMock).not.toHaveBeenCalled();
  });

  it("verifica un token válido y devuelve la identidad", async () => {
    verifyTokenMock.mockResolvedValueOnce({ sub: "user_123", sid: "sess_456" });

    const auth = await resolveAuthFromHeader("Bearer valid-token");

    expect(auth).toEqual({
      userId: "user_123",
      sessionId: "sess_456",
      claims: { sub: "user_123", sid: "sess_456" },
    });
    expect(verifyTokenMock).toHaveBeenCalledWith("valid-token", {
      secretKey: "sk_test_unit",
      clockSkewInMs: 20000,
    });
  });

  it("pasa authorizedParties cuando está configurado", async () => {
    process.env.CLERK_AUTHORIZED_PARTIES = "https://app.example.com, https://admin.example.com";
    verifyTokenMock.mockResolvedValueOnce({ sub: "user_123", sid: "sess_456" });

    await resolveAuthFromHeader("Bearer valid-token");

    expect(verifyTokenMock).toHaveBeenCalledWith("valid-token", {
      secretKey: "sk_test_unit",
      clockSkewInMs: 20000,
      authorizedParties: ["https://app.example.com", "https://admin.example.com"],
    });
  });

  it("marca como expirado un token expirado", async () => {
    verifyTokenMock.mockRejectedValueOnce(
      new TokenVerificationError({
        message: "expired",
        reason: TokenVerificationErrorReason.TokenExpired,
      }),
    );

    await expect(resolveAuthFromHeader("Bearer expired-token")).rejects.toMatchObject({
      reason: "expired",
      status: 401,
    });
  });

  it("marca como inválido un token con firma incorrecta", async () => {
    verifyTokenMock.mockRejectedValueOnce(
      new TokenVerificationError({
        message: "invalid signature",
        reason: TokenVerificationErrorReason.TokenInvalidSignature,
      }),
    );

    await expect(resolveAuthFromHeader("Bearer bad-token")).rejects.toMatchObject({
      reason: "invalid",
    });
  });

  it("rechaza tokens cuando falta CLERK_SECRET_KEY", async () => {
    delete process.env.CLERK_SECRET_KEY;

    await expect(verifyClerkToken("valid-token")).rejects.toMatchObject({
      reason: "not_configured",
      status: 401,
    });
    expect(verifyTokenMock).not.toHaveBeenCalled();
  });
});

describe("resolveOptionalAuthFromHeader", () => {
  it("devuelve null para peticiones anónimas", async () => {
    await expect(resolveOptionalAuthFromHeader(undefined)).resolves.toBeNull();
    expect(verifyTokenMock).not.toHaveBeenCalled();
  });

  it("devuelve la identidad con un token válido", async () => {
    verifyTokenMock.mockResolvedValueOnce({ sub: "user_123", sid: "sess_456" });

    await expect(resolveOptionalAuthFromHeader("Bearer valid-token")).resolves.toMatchObject({
      userId: "user_123",
      sessionId: "sess_456",
    });
  });

  it("trata un token expirado como petición anónima", async () => {
    verifyTokenMock.mockRejectedValueOnce(
      new TokenVerificationError({
        message: "expired",
        reason: TokenVerificationErrorReason.TokenExpired,
      }),
    );

    await expect(resolveOptionalAuthFromHeader("Bearer expired-token")).resolves.toBeNull();
  });

  it("trata una firma inválida como petición anónima", async () => {
    verifyTokenMock.mockRejectedValueOnce(
      new TokenVerificationError({
        message: "invalid signature",
        reason: TokenVerificationErrorReason.TokenInvalidSignature,
      }),
    );

    await expect(resolveOptionalAuthFromHeader("Bearer bad-token")).resolves.toBeNull();
  });

  it("trata la falta de CLERK_SECRET_KEY como petición anónima", async () => {
    delete process.env.CLERK_SECRET_KEY;

    await expect(resolveOptionalAuthFromHeader("Bearer valid-token")).resolves.toBeNull();
  });
});
