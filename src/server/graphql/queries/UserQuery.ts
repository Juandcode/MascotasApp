import type { QueryResolvers } from "../../../generated/graphql.js";
import { requireAuth } from "../../auth/requireAuth.ts";

export const getUsers: QueryResolvers["users"] = async (_, __, contextValue) => {
  requireAuth(contextValue.auth);

  return contextValue.db.orm.public.User.include("pets")
    .orderBy((user) => user.name.asc())
    .all();
};

export const getUser: QueryResolvers["user"] = (_, args, contextValue) => {
  requireAuth(contextValue.auth);

  return contextValue.db.orm.public.User.include("pets").first({ id: args.id });
};
