import type { MutationResolvers } from "../../../generated/graphql.js";
import { GraphQLError } from "graphql";
import { requireAuth } from "../../auth/requireAuth.ts";
import { createPhotoLostPet as createPhotoLostPetRecord } from "../../express/services/photoPetLost.ts";
import { createPetLost } from "../../express/services/petLost.ts";
import { requireCurrentUser } from "../../auth/currentUser.ts";

const createLostPet: MutationResolvers["createLostPet"] = async (_, args, contextValue) => {
  const user = await requireCurrentUser(contextValue);

  const result = await createPetLost(args.input, user, contextValue.db);

  if (!result.ok) {
    throw new GraphQLError(result.error, {
      extensions: {
        code: "BAD_USER_INPUT",
        validationErrors: result.fieldErrors,
      },
    });
  }

  return result.pet;
};

const createPhotoLostPet: MutationResolvers["createPhotoLostPet"] = async (
  _,
  args,
  contextValue,
) => {
  requireAuth(contextValue.auth);

  const result = await createPhotoLostPetRecord(args.input, contextValue.db);

  if (!result.ok) {
    throw new GraphQLError(result.error, {
      extensions: {
        code: result.status === 404 ? "NOT_FOUND" : "BAD_USER_INPUT",
        ...(result.fieldErrors ? { validationErrors: result.fieldErrors } : {}),
      },
    });
  }

  return result.photo;
};

export { createLostPet, createPhotoLostPet };
