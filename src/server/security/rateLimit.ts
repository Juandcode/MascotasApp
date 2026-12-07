import { logger } from "../../helpers/logger.ts";

export type RateLimitWindow = {
  /** Tamaño de la ventana en milisegundos. */
  windowMs: number;
  /** Máximo de peticiones permitidas dentro de la ventana. */
  max: number;
};

type Bucket = {
  count: number;
  resetAt: number;
};

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Segundos que conviene esperar antes de reintentar (0 si no está bloqueado). */
  retryAfterSeconds: number;
  /** Timestamp (ms) en el que se reinicia la ventana más restrictiva. */
  resetAt: number;
};

const MAX_TRACKED_KEYS = 50_000;
const SWEEP_EVERY_CHECKS = 1_000;

/**
 * Limitador de ventana fija en memoria. Es local al proceso: en Azure Functions
 * cada instancia mantiene su propio contador, así que es una primera barrera,
 * no un límite global distribuido.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, Bucket[]>();
  private checks = 0;

  constructor(
    readonly name: string,
    private readonly windows: readonly RateLimitWindow[],
  ) {
    if (windows.length === 0) {
      throw new Error("RateLimiter requires at least one window");
    }
  }

  check(key: string, now = Date.now()): RateLimitResult {
    let bucket = this.buckets.get(key);

    if (!bucket) {
      bucket = this.windows.map((window) => ({
        count: 0,
        resetAt: now + window.windowMs,
      }));
      this.buckets.set(key, bucket);
    }

    let allowed = true;
    let limit = Number.POSITIVE_INFINITY;
    let remaining = Number.POSITIVE_INFINITY;
    let retryAfterMs = 0;
    let resetAt = now;

    for (let index = 0; index < this.windows.length; index += 1) {
      const window = this.windows[index];
      const counter = bucket[index];

      if (now >= counter.resetAt) {
        counter.count = 0;
        counter.resetAt = now + window.windowMs;
      }

      counter.count += 1;

      limit = Math.min(limit, window.max);
      remaining = Math.min(remaining, Math.max(0, window.max - counter.count));
      resetAt = Math.max(resetAt, counter.resetAt);

      if (counter.count > window.max) {
        allowed = false;
        retryAfterMs = Math.max(retryAfterMs, counter.resetAt - now);
      }
    }

    this.checks += 1;
    if (this.checks % SWEEP_EVERY_CHECKS === 0) {
      this.sweep(now);
    }

    return {
      allowed,
      limit,
      remaining,
      retryAfterSeconds: Math.max(0, Math.ceil(retryAfterMs / 1000)),
      resetAt,
    };
  }

  reset(): void {
    this.buckets.clear();
    this.checks = 0;
  }

  private sweep(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.every((counter) => now >= counter.resetAt)) {
        this.buckets.delete(key);
      }
    }

    if (this.buckets.size <= MAX_TRACKED_KEYS) {
      return;
    }

    const excess = this.buckets.size - MAX_TRACKED_KEYS;
    let removed = 0;

    for (const key of this.buckets.keys()) {
      this.buckets.delete(key);
      removed += 1;
      if (removed >= excess) {
        break;
      }
    }
  }
}

export type RateLimitConfig = {
  enabled: boolean;
  graphql: {
    perSecond: number;
    perMinute: number;
  };
  upload: {
    perMinute: number;
  };
};

function readPositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadRateLimitConfig(): RateLimitConfig {
  return {
    enabled: process.env.RATE_LIMIT_ENABLED?.trim().toLowerCase() !== "false",
    graphql: {
      perSecond: readPositiveInt(process.env.RATE_LIMIT_GRAPHQL_PER_SECOND, 20),
      perMinute: readPositiveInt(process.env.RATE_LIMIT_GRAPHQL_PER_MINUTE, 300),
    },
    upload: {
      perMinute: readPositiveInt(process.env.RATE_LIMIT_UPLOAD_PER_MINUTE, 10),
    },
  };
}

export type RateLimiters = {
  config: RateLimitConfig;
  graphql: RateLimiter;
  upload: RateLimiter;
};

let cached: RateLimiters | null = null;

/**
 * Se construye de forma perezosa para leer `.env` después de que `dotenv/config`
 * se haya cargado (lo hace `src/server/infrastructure/prisma.ts`).
 */
export function getRateLimiters(): RateLimiters {
  if (!cached) {
    const config = loadRateLimitConfig();
    cached = {
      config,
      graphql: new RateLimiter("graphql", [
        { windowMs: 1_000, max: config.graphql.perSecond },
        { windowMs: 60_000, max: config.graphql.perMinute },
      ]),
      upload: new RateLimiter("upload", [{ windowMs: 60_000, max: config.upload.perMinute }]),
    };
  }

  return cached;
}

export function resetRateLimiters(): void {
  cached = null;
}

export function rateLimitHeaders(result: RateLimitResult): Record<string, string> {
  return {
    "Retry-After": String(result.retryAfterSeconds),
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(Math.ceil(result.resetAt / 1000)),
  };
}

/**
 * Obtiene la IP del cliente desde los headers que añade el proxy de Azure.
 * El primer valor de `x-forwarded-for` es el cliente original.
 */
export function getClientIpFromHeaders(headers: Headers, fallback = "unknown"): string {
  const forwarded = headers.get("x-forwarded-for");

  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) {
      return first;
    }
  }

  const realIp = headers.get("x-real-ip")?.trim();
  return realIp || fallback;
}

export function logRateLimitBlock(limiterName: string, result: RateLimitResult): void {
  logger.warn(
    `[rate-limit] blocked limiter=${limiterName} retryAfterSeconds=${result.retryAfterSeconds}`,
  );
}
