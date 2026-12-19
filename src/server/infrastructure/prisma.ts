import "dotenv/config";
import postgres, { type PostgresClient } from "@prisma/orm-postgres/runtime";
import { contractFromJson } from "@prisma/orm-postgres/static";
import type { SqlMiddleware } from "@prisma/orm-postgres/family-runtime";
import type { Contract } from "../../prisma/contract.d.ts";
import contractJson from "../../prisma/contract.json" with { type: "json" };
import { logger } from "../../helpers/logger.ts";

/**
 * Contrato de Prisma 8 emitido desde `prisma/schema.prisma`
 * (`pnpm exec prisma contract emit`). Es la única fuente de tipos del cliente.
 */
export const contract = contractFromJson<Contract>(contractJson);

/**
 * Logger de sentencias SQL. Solo se emite con `environment=dev` porque usa el
 * nivel `debug` del logger compartido; nunca registra los parámetros.
 */
const queryLogger: SqlMiddleware = {
  name: "query-logger",
  familyId: "sql",
  beforeEncode(plan) {
    logger.debug("SQL:", plan.sql);
  },
};

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  logger.warn(
    "[startup] DATABASE_URL is not set: the server will start, but database queries will fail",
  );
}

/**
 * Cliente único de Prisma 8. La conexión es perezosa: el pool se crea en la
 * primera consulta, así que importar este módulo no abre conexiones.
 */
export const prisma: PostgresClient<Contract> = postgres({
  contract,
  url: connectionString,
  middleware: [queryLogger],
});

export type Db = typeof prisma;

/**
 * Miembros que necesitan las funciones que escriben en base de datos: sirve
 * tanto el cliente completo (`db`) como el `tx` que entrega `db.transaction`.
 */
export type DbExecutor = Pick<Db, "orm" | "raw" | "execute" | "query">;
