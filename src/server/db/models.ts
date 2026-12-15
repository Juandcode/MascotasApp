import type { Models } from "../../prisma/contract.d.ts";
import type { Scalars, Shape } from "@prisma/orm-postgres/family-contract/types";

/**
 * Tipos de fila del contrato de Prisma 8 (`src/prisma/contract.d.ts`).
 *
 * `Scalars<Model>` es la fila sin relaciones, que es lo que devuelve una
 * consulta por defecto. `Shape<Model, { "+": relacion }>` añade solo las
 * relaciones que la consulta carga con `.include(...)`.
 */
export type User = Scalars<Models.public_User>;
export type PetLost = Scalars<Models.public_PetLost>;
export type PhotoPetLost = Scalars<Models.public_PhotoPetLost>;
export type PetLostAnalysis = Scalars<Models.public_PetLostAnalysis>;

export type UserWithPets = Shape<Models.public_User, { "+": "pets" }>;
export type PetLostWithUser = Shape<Models.public_PetLost, { "+": "user" }>;
export type PetLostAnalysisWithPet = Shape<Models.public_PetLostAnalysis, { "+": "petLost" }>;
export type PhotoPetLostWithPet = Shape<Models.public_PhotoPetLost, { "+": "petLost" }>;
