import type { PetLostAnalysis } from "../../db/models.ts";
import type { DbExecutor } from "../../infrastructure/prisma.ts";

/**
 * Resumen del análisis de las fotos que se persiste junto a la mascota: las
 * razas probables (ya traducidas a español) y el color detectado.
 */
export type PetLostAnalysisInput = {
  razasProbables?: { raza: string }[];
  color?: string | null;
};

export type InsertPetLostAnalysisInput = {
  petId: string;
  analysis: PetLostAnalysisInput;
};

function textOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Inserta la fila `PetLostAnalysis` (relación 1 a 1 con `PetLost`): guarda las
 * 3 primeras razas probables en `race1`..`race3` y el color en `color`. Usa el
 * ejecutor recibido (`db` o un `tx` de `db.transaction`) para formar parte de la
 * misma transacción que el alta de la mascota y sus fotos.
 */
export async function insertPetLostAnalysis(
  input: InsertPetLostAnalysisInput,
  executor: DbExecutor,
): Promise<PetLostAnalysis> {
  const races = input.analysis.razasProbables ?? [];

  return executor.orm.public.PetLostAnalysis.create({
    petId: input.petId,
    race1: textOrNull(races[0]?.raza),
    race2: textOrNull(races[1]?.raza),
    race3: textOrNull(races[2]?.raza),
    color: textOrNull(input.analysis.color),
  });
}
