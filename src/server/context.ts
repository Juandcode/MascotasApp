import type { Db } from "./infrastructure/prisma.ts";
import type { AuthUser } from "./auth/clerk.ts";

export type MyContext = {
  db: Db;
  /** Identidad de Clerk verificada, o `null` para peticiones anónimas. */
  auth: AuthUser | null;
};
