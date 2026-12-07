import { describe, expect, it } from "vitest";
import { RateLimiter, getClientIpFromHeaders } from "../src/server/security/rateLimit.ts";

describe("RateLimiter", () => {
  it("permite hasta el máximo de la ventana y bloquea el exceso", () => {
    const limiter = new RateLimiter("test", [{ windowMs: 1_000, max: 2 }]);

    expect(limiter.check("ip", 0).allowed).toBe(true);
    expect(limiter.check("ip", 100).allowed).toBe(true);

    const blocked = limiter.check("ip", 200);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(1);

    expect(limiter.check("ip", 1_000).allowed).toBe(true);
  });

  it("aplica todas las ventanas configuradas", () => {
    const limiter = new RateLimiter("test", [
      { windowMs: 1_000, max: 5 },
      { windowMs: 60_000, max: 3 },
    ]);

    expect(limiter.check("ip", 0).allowed).toBe(true);
    expect(limiter.check("ip", 1).allowed).toBe(true);
    expect(limiter.check("ip", 2).allowed).toBe(true);
    expect(limiter.check("ip", 3).allowed).toBe(false);
  });

  it("separa los contadores por clave", () => {
    const limiter = new RateLimiter("test", [{ windowMs: 1_000, max: 1 }]);

    expect(limiter.check("a", 0).allowed).toBe(true);
    expect(limiter.check("b", 0).allowed).toBe(true);
    expect(limiter.check("a", 0).allowed).toBe(false);
  });

  it("reinicia los contadores con reset", () => {
    const limiter = new RateLimiter("test", [{ windowMs: 1_000, max: 1 }]);

    expect(limiter.check("ip", 0).allowed).toBe(true);
    expect(limiter.check("ip", 0).allowed).toBe(false);

    limiter.reset();

    expect(limiter.check("ip", 0).allowed).toBe(true);
  });
});

describe("getClientIpFromHeaders", () => {
  it("usa el primer valor de x-forwarded-for", () => {
    const headers = new Headers({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" });
    expect(getClientIpFromHeaders(headers)).toBe("1.2.3.4");
  });

  it("usa x-real-ip como alternativa", () => {
    const headers = new Headers({ "x-real-ip": "9.9.9.9" });
    expect(getClientIpFromHeaders(headers)).toBe("9.9.9.9");
  });

  it("devuelve unknown cuando no hay headers de proxy", () => {
    expect(getClientIpFromHeaders(new Headers())).toBe("unknown");
  });
});
