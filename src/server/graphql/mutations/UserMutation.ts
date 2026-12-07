import type { MutationResolvers } from "../../../generated/graphql.js";
import { requireAuth } from "../../auth/requireAuth.ts";

export const createUser: MutationResolvers["createUser"] = (_, args, contextValue) => {
  requireAuth(contextValue.auth);

  return contextValue.db.user.create({
    data: args.input,
    include: { pets: true },
  });
};
