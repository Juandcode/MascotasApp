import type { User } from "../../generated/prisma/client.ts";
import type { AuthUser } from "../auth/clerk.ts";

declare global {
  namespace Express {
    interface Request {
      /** Identidad de Clerk verificada por `clerkAuthMiddleware`. */
      auth: AuthUser | null;
      /** Fila local `user` aprovisionada por `requireUserMiddleware`. */
      user: User | null;
    }
  }
}

export {};
