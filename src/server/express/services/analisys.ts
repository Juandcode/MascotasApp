import { RawImage } from "@huggingface/transformers";
import { loadVisionModels, type VisionModels } from "../../infrastructure/vision.ts";
import { ETIQUETA_MESTIZO_PERRO, ETIQUETA_MESTIZO_GATO, RAZAS_PERRO, RAZAS_GATO } from "./razas.ts";

type BoundingBox = { xmin: number; ymin: number; xmax: number; ymax: number };
type Clasificador = { etiquetas: string[]; vectores: number[][] };
type Plantilla = (etiqueta: string) => string;
type Sustantivo = "dog" | "cat" | "animal";

const UMBRAL_DETECCION = 0.6;
const UMBRAL_RAZA = 0.2;
const TAMANO_LOTE = 32;

const ANIMALES: Record<string, string> = {
  dog: "perro",
  cat: "gato",
  bird: "ave",
  horse: "caballo",
  sheep: "oveja",
  cow: "vaca",
  elephant: "elefante",
  bear: "oso",
  zebra: "cebra",
  giraffe: "jirafa",
};

const COLORES: Record<string, string> = {
  white: "blanco",
  black: "negro",
  "black and white": "blanco y negro",
  brown: "marrón",
  "brown and white": "marrón y blanco",
  "golden or cream": "dorado / crema",
  gray: "gris",
  "black and brown": "negro y marrón",
  tricolor: "tricolor",
  spotted: "manchado",
};

type ResultadoAnalisis = {
  esAnimal: boolean;
  mensaje?: string;
  tipo?: string;
  confianzaTipo?: number;
  cantidadAnimales?: number;
  raza?: string;
  razasProbables?: { raza: string; confianza: number }[];
  top10?: { raza: string; confianza: number }[];
  color?: string;
  confianzaColor?: number;
  embedding?: number[];
};

function area(box: BoundingBox): number {
  return (box.xmax - box.xmin) * (box.ymax - box.ymin);
}

function recortar(imagen: RawImage, box: BoundingBox): Promise<RawImage> {
  const mx = (box.xmax - box.xmin) * 0.05;
  const my = (box.ymax - box.ymin) * 0.05;
  const x0 = Math.max(0, Math.round(box.xmin - mx));
  const y0 = Math.max(0, Math.round(box.ymin - my));
  const x1 = Math.min(imagen.width, Math.round(box.xmax + mx));
  const y1 = Math.min(imagen.height, Math.round(box.ymax + my));
  return imagen.crop([x0, y0, x1, y1]);
}

// ---------------------------------------------------------------------
// Textos de CLIP
// ---------------------------------------------------------------------

// CORRECCIÓN 1: antes solo se procesaba el primer lote (textos.slice(0, 32)),
// así que solo las primeras 32 razas tenían vector. Ahora se recorren todos los lotes.
async function embeddingsDeTextos(models: VisionModels, textos: string[]): Promise<number[][]> {
  const filas: number[][] = [];

  for (let i = 0; i < textos.length; i += TAMANO_LOTE) {
    const lote = textos.slice(i, i + TAMANO_LOTE);

    const inputs = models.tokenizer(lote, { padding: true, truncation: true });
    const { text_embeds } = (await models.clipTexto(inputs)) as {
      text_embeds: {
        normalize: (p: number, dim: number) => { dims: number[]; data: Float32Array };
      };
    };
    const norm = text_embeds.normalize(2, -1);
    const dim = norm.dims[1];

    for (let j = 0; j < lote.length; j++) {
      filas.push(Array.from(norm.data.slice(j * dim, (j + 1) * dim)));
    }
  }

  return filas;
}

// Promedia varias frases por etiqueta (mejora la precisión de CLIP)
async function crearClasificador(
  models: VisionModels,
  etiquetas: string[],
  plantillas: Plantilla[],
): Promise<Clasificador> {
  const n = etiquetas.length;
  const textos = plantillas.flatMap((p) => etiquetas.map((e) => p(e)));
  const emb = await embeddingsDeTextos(models, textos);

  if (emb.length !== textos.length) {
    throw new Error(`Embeddings de texto incompletos: ${emb.length} de ${textos.length}`);
  }

  const dim = emb[0].length;
  const vectores = etiquetas.map((_, i) => {
    const prom = new Array<number>(dim).fill(0);
    for (let t = 0; t < plantillas.length; t++) {
      const v = emb[t * n + i];
      for (let k = 0; k < dim; k++) prom[k] += v[k];
    }
    const norma = Math.sqrt(prom.reduce((s, x) => s + x * x, 0));
    return prom.map((x) => x / norma);
  });

  return { etiquetas, vectores };
}

// CORRECCIÓN 2: los clasificadores se construyen UNA sola vez y se guardan.
// Antes se recalculaban los textos de las ~200 razas en cada foto.
type Clasificadores = {
  perro: Clasificador;
  gato: Clasificador;
  color: Record<Sustantivo, Clasificador>;
};

const frasesPerro = (r: string): string[] =>
  r === ETIQUETA_MESTIZO_PERRO
    ? [`a photo of a ${r}`, `a photo of a ${r}.`, `a close-up photo of a ${r}`]
    : [
        `a photo of a ${r}, a breed of dog.`,
        `a photo of a ${r} dog.`,
        `a close-up photo of a ${r}.`,
      ];

const frasesGato = (r: string): string[] =>
  r === ETIQUETA_MESTIZO_GATO
    ? [`a photo of a ${r}`, `a photo of a ${r}.`, `a close-up photo of a ${r}`]
    : [
        `a photo of a ${r} cat.`,
        `a photo of a ${r}, a breed of cat.`,
        `a close-up photo of a ${r} cat.`,
      ];

async function construirClasificadores(models: VisionModels): Promise<Clasificadores> {
  const etiquetasPerro = [...RAZAS_PERRO, ETIQUETA_MESTIZO_PERRO];
  const etiquetasGato = [...RAZAS_GATO, ETIQUETA_MESTIZO_GATO];
  const coloresClaves = Object.keys(COLORES);

  const perro = await crearClasificador(
    models,
    etiquetasPerro,
    [0, 1, 2].map((i) => (r: string) => frasesPerro(r)[i]),
  );
  const gato = await crearClasificador(
    models,
    etiquetasGato,
    [0, 1, 2].map((i) => (r: string) => frasesGato(r)[i]),
  );

  const color = {} as Record<Sustantivo, Clasificador>;
  for (const sustantivo of ["dog", "cat", "animal"] as const) {
    color[sustantivo] = await crearClasificador(models, coloresClaves, [
      (c) => `a photo of a ${c} ${sustantivo}`,
    ]);
  }

  return { perro, gato, color };
}

const cacheClasificadores = new WeakMap<VisionModels, Promise<Clasificadores>>();

function obtenerClasificadores(models: VisionModels): Promise<Clasificadores> {
  let promesa = cacheClasificadores.get(models);
  if (!promesa) {
    promesa = construirClasificadores(models);
    cacheClasificadores.set(models, promesa);
    promesa.catch(() => cacheClasificadores.delete(models)); // si falla, permite reintentar
  }
  return promesa;
}

function clasificar(
  imgEmb: number[],
  clasificador: Clasificador,
): { etiqueta: string; score: number }[] {
  const logits = clasificador.vectores.map((v) => {
    let s = 0;
    for (let k = 0; k < v.length; k++) {
      s += imgEmb[k] * v[k];
    }
    return 100 * s;
  });
  const max = Math.max(...logits);
  const exps = logits.map((l) => Math.exp(l - max));
  const suma = exps.reduce((a, b) => a + b, 0);
  return clasificador.etiquetas
    .map((etiqueta, i) => ({ etiqueta, score: exps[i] / suma }))
    .sort((a, b) => b.score - a.score);
}

// ---------------------------------------------------------------------
// Embeddings de imagen
// ---------------------------------------------------------------------
async function embeddingClip(models: VisionModels, imagen: RawImage): Promise<number[]> {
  const inputs = await models.clipVisionProcesador(imagen);
  const { image_embeds } = (await models.clipVision(inputs)) as {
    image_embeds: { normalize: (p: number, dim: number) => { dims: number[]; data: Float32Array } };
  };
  const norm = image_embeds.normalize(2, -1);
  return Array.from(norm.data);
}

async function embeddingDino(models: VisionModels, imagen: RawImage): Promise<number[]> {
  const inputs = await models.dinoProcesador(imagen);
  const { last_hidden_state } = (await models.dinoModelo(inputs)) as {
    last_hidden_state: { dims: number[]; data: Float32Array };
  };
  const dim = last_hidden_state.dims[last_hidden_state.dims.length - 1];
  const cls = Array.from(last_hidden_state.data.slice(0, dim));
  const norma = Math.sqrt(cls.reduce((s, v) => s + v * v, 0));
  if (norma === 0) {
    return cls;
  }
  return cls.map((v) => v / norma);
}

// ---------------------------------------------------------------------
// Análisis principal
// ---------------------------------------------------------------------
export async function analizarFoto(
  imagen: string | URL | Blob,
  { conEmbedding = false, debug = false }: { conEmbedding?: boolean; debug?: boolean } = {},
): Promise<ResultadoAnalisis> {
  const models = await loadVisionModels();
  const clasificadores = await obtenerClasificadores(models);

  const image = await RawImage.read(imagen);
  const detecciones = await models.detector(image, { threshold: UMBRAL_DETECCION });
  const animales = detecciones
    .filter((d) => ANIMALES[d.label])
    .sort((a, b) => area(b.box) - area(a.box));

  if (animales.length === 0) {
    return { esAnimal: false, mensaje: "No se detectó ningún animal en la foto" };
  }

  const principal = animales[0];
  const tipo = ANIMALES[principal.label];
  const recorte = await recortar(image, principal.box);

  const resultado: ResultadoAnalisis = {
    esAnimal: true,
    tipo,
    confianzaTipo: Number(principal.score.toFixed(3)),
    cantidadAnimales: animales.length,
  };

  // Un solo cálculo de imagen con CLIP sirve para raza y color
  const imgEmb = await embeddingClip(models, recorte);

  if (principal.label === "dog" || principal.label === "cat") {
    const esPerro = principal.label === "dog";
    const ranking = clasificar(imgEmb, esPerro ? clasificadores.perro : clasificadores.gato);
    const etiquetaMestiza = esPerro ? ETIQUETA_MESTIZO_PERRO : ETIQUETA_MESTIZO_GATO;
    const top = ranking[0];

    resultado.raza =
      top.etiqueta === etiquetaMestiza || top.score < UMBRAL_RAZA
        ? "mestizo / criollo / no identificada"
        : top.etiqueta;
    resultado.razasProbables = ranking.slice(0, 3).map((r) => ({
      raza: r.etiqueta === etiquetaMestiza ? "mestizo / criollo" : r.etiqueta,
      confianza: Number(r.score.toFixed(3)),
    }));
    if (debug) {
      resultado.top10 = ranking.slice(0, 10).map((r) => ({
        raza: r.etiqueta,
        confianza: Number(r.score.toFixed(3)),
      }));
    }
  }

  const sustantivo: Sustantivo =
    principal.label === "dog" ? "dog" : principal.label === "cat" ? "cat" : "animal";
  const colorRanking = clasificar(imgEmb, clasificadores.color[sustantivo]);
  resultado.color = COLORES[colorRanking[0].etiqueta];
  resultado.confianzaColor = Number(colorRanking[0].score.toFixed(3));

  if (conEmbedding) {
    resultado.embedding = await embeddingDino(models, recorte);
  }

  return resultado;
}
