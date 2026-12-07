import type { AuthUser } from "../auth/clerk.ts";

declare global {
  namespace Express {
    interface Request {
      /** Identidad de Clerk verificada por `clerkAuthMiddleware`. */
      auth: AuthUser | null;
    }
  }
}

export {};
