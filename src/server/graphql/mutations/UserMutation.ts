import type { MutationResolvers } from "../../../generated/graphql.js";
import { requireCurrentUser } from "../../auth/currentUser.ts";

/**
 * Aprovisiona el usuario local del token de Clerk: toma email, nombre y
 * apellido del perfil verificado y hace upsert por email. Es el único lugar
 * donde se crean filas de `user`; las mascotas se crean aparte con el `id`
 * que devuelve esta mutación.
 */
export const createUser: MutationResolvers["createUser"] = (_, __, contextValue) =>
  requireCurrentUser(contextValue);
