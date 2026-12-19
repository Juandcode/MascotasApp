import { PetLostCreationStatus, type QueryResolvers } from "../../../generated/graphql.js";
import { GraphQLError } from "graphql";
import { z } from "zod";
import { requireCurrentUser } from "../../auth/currentUser.ts";

export const getPets: QueryResolvers["pets"] = async (_, __, contextValue) =>
  contextValue.db.orm.public.PetLost.include("user")
    .include("photos")
    .where((pet) => pet.statusCreation.eq(PetLostCreationStatus.Finish))
    .orderBy((pet) => pet.createdAt.desc())
    .all();

export const getPetsByUser: QueryResolvers["pets"] = async (_, __, contextValue) => {
  const user = await requireCurrentUser(contextValue);

  return contextValue.db.orm.public.PetLost.include("photos")
    .include("analysis")
    .where((pet) => pet.userId.eq(user.id))
    .orderBy((pet) => pet.createdAt.desc())
    .all();
};
export const getPet: QueryResolvers["pet"] = (_, args, contextValue) => {
  const parsed = z.uuid().safeParse(args.id);

  if (!parsed.success) {
    throw new GraphQLError("Error de validación en los datos enviados", {
      extensions: {
        code: "BAD_USER_INPUT",
        validationErrors: z.flattenError(parsed.error).fieldErrors,
      },
    });
  }
  return contextValue.db.orm.public.PetLost.include("user").first({ id: parsed.data });
};
