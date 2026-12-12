import { describe, expect, it } from "vitest";
import {
  ETIQUETA_MESTIZO_GATO,
  ETIQUETA_MESTIZO_PERRO,
  RAZAS_GATO,
  RAZAS_PERRO,
} from "../src/server/express/services/razas.ts";
import { NOMBRES_RAZA_ES, nombreRazaEs } from "../src/server/express/services/razasEs.ts";

describe("nombreRazaEs", () => {
  it("traduce las etiquetas de CLIP al español", () => {
    expect(nombreRazaEs("German Shepherd")).toBe("Pastor alemán");
    expect(nombreRazaEs("Labrador Retriever")).toBe("Labrador retriever");
    expect(nombreRazaEs("Sphynx")).toBe("Esfinge (sphynx)");
    expect(nombreRazaEs("Siamese")).toBe("Siamés");
  });

  it("traduce las etiquetas de mestizo", () => {
    expect(nombreRazaEs(ETIQUETA_MESTIZO_PERRO)).toBe("mestizo / criollo");
    expect(nombreRazaEs(ETIQUETA_MESTIZO_GATO)).toBe("mestizo / criollo");
  });

  it("devuelve la etiqueta original si no hay traducción", () => {
    expect(nombreRazaEs("Raza inventada")).toBe("Raza inventada");
  });

  it("cubre todas las razas de las listas de detección", () => {
    const etiquetas = [
      ...RAZAS_PERRO,
      ...RAZAS_GATO,
      ETIQUETA_MESTIZO_PERRO,
      ETIQUETA_MESTIZO_GATO,
    ];
    const faltantes = etiquetas.filter((etiqueta) => !(etiqueta in NOMBRES_RAZA_ES));

    expect(faltantes).toEqual([]);
    expect(Object.keys(NOMBRES_RAZA_ES)).toHaveLength(etiquetas.length);
  });
});
