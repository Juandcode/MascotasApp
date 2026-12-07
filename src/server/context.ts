import type { PrismaClient } from "../generated/prisma/client.ts";
import type { AuthUser } from "./auth/clerk.ts";

export type MyContext = {
  db: PrismaClient;
  /** Identidad de Clerk verificada, o `null` para peticiones anónimas. */
  auth: AuthUser | null;
};
