import type { QueryResolvers } from "../../../generated/graphql.js";
import { requireAuth } from "../../auth/requireAuth.ts";

export const getUsers: QueryResolvers["users"] = (_, __, contextValue) => {
  requireAuth(contextValue.auth);

  return contextValue.db.user.findMany({
    orderBy: { name: "asc" },
    include: { pets: true },
  });
};

export const getUser: QueryResolvers["user"] = (_, args, contextValue) => {
  requireAuth(contextValue.auth);

  return contextValue.db.user.findUnique({
    where: { id: args.id },
    include: { pets: true },
  });
};
