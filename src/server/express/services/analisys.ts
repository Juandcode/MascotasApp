import { RawImage } from "@huggingface/transformers";
import { loadVisionModels, type VisionModels } from "../../infrastructure/vision.ts";
import { ETIQUETA_MESTIZO_PERRO, ETIQUETA_MESTIZO_GATO, RAZAS_PERRO, RAZAS_GATO } from "./razas.ts";
import { nombreRazaEs } from "./razasEs.ts";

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
  /*bird: "ave",
  horse: "caballo",
  sheep: "oveja",
  cow: "vaca",
  elephant: "elefante",
  bear: "oso",
  zebra: "cebra",
  giraffe: "jirafa",*/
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
        : nombreRazaEs(top.etiqueta);
    resultado.razasProbables = ranking.slice(0, 3).map((r) => ({
      raza: nombreRazaEs(r.etiqueta),
      confianza: Number(r.score.toFixed(3)),
    }));
    if (debug) {
      resultado.top10 = ranking.slice(0, 10).map((r) => ({
        raza: nombreRazaEs(r.etiqueta),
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

// =====================================================================
// PEGA ESTE BLOQUE AL FINAL DE TU analisis.ts (debajo de analizarFoto).
// No modifica tu analizarFoto: solo agrega analizarFotos (varias fotos del mismo animal).
// Usa lo que ya tienes en el archivo: loadVisionModels, obtenerClasificadores,
// RawImage, ANIMALES, COLORES, UMBRAL_DETECCION, UMBRAL_RAZA, area, recortar,
// embeddingClip, embeddingDino, clasificar, Clasificadores, Sustantivo,
// ETIQUETA_MESTIZO_PERRO y ETIQUETA_MESTIZO_GATO.
// =====================================================================

type Puntaje = { etiqueta: string; score: number };

// Parecido mínimo (coseno de DINOv2, de -1 a 1) para considerar que dos fotos son del MISMO animal.
// OJO: es un valor inicial. Calíbralo con tus fotos mirando "similitud" en las respuestas:
// mismo perro desde distintos ángulos vs. perros distintos. Se puede cambiar sin tocar código:
// variable de entorno UMBRAL_MISMO_ANIMAL.
export const UMBRAL_MISMO_ANIMAL = Number(process.env.UMBRAL_MISMO_ANIMAL ?? 0.5);

export type ResultadoMultiple = {
  esAnimal: boolean;
  mensaje?: string;
  tipo?: string;
  confianzaTipo?: number;
  fotosAnalizadas: number;
  fotosDescartadas: { indice: number; motivo: string; similitud?: number }[];
  raza?: string;
  razasProbables?: { raza: string; confianza: number }[];
  concordanciaRaza?: number; // 0 a 1: qué fracción de las fotos coincide con la raza final
  top10?: { raza: string; confianza: number }[];
  color?: string;
  confianzaColor?: number;
  concordanciaColor?: number;
  porFoto: {
    indice: number;
    tipo: string;
    confianzaTipo: number;
    cantidadAnimales: number;
    razaTop?: string;
    colorTop: string;
    similitudConReferencia?: number; // parecido con la foto de referencia (solo con 2+ fotos)
  }[];
  embeddings?: { indice: number; embedding: number[] }[];
};

type FotoProcesada = {
  indice: number;
  tipoLabel: string; // 'dog', 'cat', ...
  tipo: string; // 'perro', 'gato', ...
  confianzaTipo: number;
  cantidadAnimales: number;
  rankingRaza?: Puntaje[]; // solo perros y gatos
  rankingColor: Puntaje[];
  embedding?: number[];
};

// Procesa UNA foto y devuelve los rankings completos (sin decidir todavía). null = sin animal.
async function procesarFoto(
  models: VisionModels,
  clasificadores: Clasificadores,
  entrada: string | URL | Blob,
  indice: number,
  conEmbedding: boolean,
): Promise<FotoProcesada | null> {
  const image = await RawImage.read(entrada);
  const detecciones = await models.detector(image, { threshold: UMBRAL_DETECCION });
  const animales = detecciones
    .filter((d) => ANIMALES[d.label])
    .sort((a, b) => area(b.box) - area(a.box));

  if (animales.length === 0) return null;

  const principal = animales[0];
  const recorte = await recortar(image, principal.box);
  const imgEmb = await embeddingClip(models, recorte); // sirve para raza y color

  const esPerro = principal.label === "dog";
  const esGato = principal.label === "cat";
  const sustantivo: Sustantivo = esPerro ? "dog" : esGato ? "cat" : "animal";

  return {
    indice,
    tipoLabel: principal.label,
    tipo: ANIMALES[principal.label],
    confianzaTipo: principal.score,
    cantidadAnimales: animales.length,
    rankingRaza:
      esPerro || esGato
        ? clasificar(imgEmb, esPerro ? clasificadores.perro : clasificadores.gato)
        : undefined,
    rankingColor: clasificar(imgEmb, clasificadores.color[sustantivo]),
    embedding: conEmbedding ? await embeddingDino(models, recorte) : undefined,
  };
}

// Promedia (ponderado) las probabilidades de cada etiqueta entre varias fotos
function promediarPuntajes(rankings: Puntaje[][], pesos: number[]): Puntaje[] {
  const total = pesos.reduce((a, b) => a + b, 0);
  const suma = new Map<string, number>();
  rankings.forEach((ranking, i) => {
    for (const p of ranking) {
      suma.set(p.etiqueta, (suma.get(p.etiqueta) ?? 0) + p.score * pesos[i]);
    }
  });
  return [...suma.entries()]
    .map(([etiqueta, s]) => ({ etiqueta, score: s / total }))
    .sort((a, b) => b.score - a.score);
}

const productoPunto = (a: number[], b: number[]): number => {
  let s = 0;
  for (let k = 0; k < a.length; k++) s += a[k] * b[k];
  return s;
};

// Decide qué fotos son del MISMO animal comparando sus huellas visuales (DINOv2).
// - Referencia: la foto más parecida al resto (si hay empate, la primera).
// - Se acepta una foto si se parece a alguna ya aceptada (así sirven fotos de frente, perfil, etc.).
// - Las que no se parecen a ninguna se rechazan.
function filtrarMismoAnimal(
  fotos: FotoProcesada[],
  umbral: number,
): {
  aceptadas: FotoProcesada[];
  rechazadas: { foto: FotoProcesada; similitud: number }[];
  similitudConReferencia: Map<number, number>;
} {
  const n = fotos.length;
  if (n < 2) return { aceptadas: fotos, rechazadas: [], similitudConReferencia: new Map() };

  const emb = fotos.map((f) => f.embedding as number[]);
  const S = emb.map((a) => emb.map((b) => productoPunto(a, b)));

  let ref = 0;
  let mejor = -Infinity;
  for (let i = 0; i < n; i++) {
    const suma = S[i].reduce((acc, v, j) => (j === i ? acc : acc + v), 0);
    if (suma > mejor) {
      mejor = suma;
      ref = i;
    }
  }

  const aceptadas = new Set<number>([ref]);
  let cambio = true;
  while (cambio) {
    cambio = false;
    for (let j = 0; j < n; j++) {
      if (aceptadas.has(j)) continue;
      const maxSim = Math.max(...[...aceptadas].map((i) => S[i][j]));
      if (maxSim >= umbral) {
        aceptadas.add(j);
        cambio = true;
      }
    }
  }

  const similitudConReferencia = new Map<number, number>();
  fotos.forEach((f, j) => similitudConReferencia.set(f.indice, Number(S[ref][j].toFixed(3))));

  return {
    aceptadas: fotos.filter((_, j) => aceptadas.has(j)),
    rechazadas: fotos
      .map((foto, j) => ({ foto, j }))
      .filter(({ j }) => !aceptadas.has(j))
      .map(({ foto, j }) => ({
        foto,
        similitud: Math.max(...[...aceptadas].map((i) => S[i][j])),
      })),
    similitudConReferencia,
  };
}

// ---------------------------------------------------------------------
// Análisis de UNA O VARIAS fotos del mismo animal
// ---------------------------------------------------------------------
export async function analizarFotos(
  imagenes: (string | URL | Blob)[],
  {
    conEmbedding = false,
    debug = false,
    verificarMismoAnimal = true,
    umbralMismoAnimal = UMBRAL_MISMO_ANIMAL,
  }: {
    conEmbedding?: boolean;
    debug?: boolean;
    verificarMismoAnimal?: boolean;
    umbralMismoAnimal?: number;
  } = {},
): Promise<ResultadoMultiple> {
  const models = await loadVisionModels();
  const clasificadores = await obtenerClasificadores(models);

  const fotosDescartadas: { indice: number; motivo: string; similitud?: number }[] = [];
  const procesadas: FotoProcesada[] = [];

  // Para comparar fotos entre sí hace falta la huella de cada una (aunque el llamador no la pida)
  const verificar = verificarMismoAnimal && imagenes.length > 1;
  const necesitaEmbedding = conEmbedding || verificar;

  // 1) Procesar cada foto; las que fallan o no tienen animal se descartan sin frenar las demás
  for (let i = 0; i < imagenes.length; i++) {
    try {
      const r = await procesarFoto(models, clasificadores, imagenes[i], i, necesitaEmbedding);
      if (r) procesadas.push(r);
      else fotosDescartadas.push({ indice: i, motivo: "No se detectó ningún animal" });
    } catch {
      fotosDescartadas.push({ indice: i, motivo: "No se pudo leer la imagen" });
    }
  }

  if (procesadas.length === 0) {
    return {
      esAnimal: false,
      mensaje: "No se detectó ningún animal en las fotos",
      fotosAnalizadas: 0,
      fotosDescartadas,
      porFoto: [],
    };
  }

  // 2) Tipo de animal por mayoría (ponderada por la confianza de detección)
  const pesoPorTipo = new Map<string, number>();
  for (const f of procesadas) {
    pesoPorTipo.set(f.tipoLabel, (pesoPorTipo.get(f.tipoLabel) ?? 0) + f.confianzaTipo);
  }
  const tipoGanador = [...pesoPorTipo.entries()].sort((a, b) => b[1] - a[1])[0][0];

  let usadas = procesadas.filter((f) => {
    if (f.tipoLabel === tipoGanador) return true;
    fotosDescartadas.push({
      indice: f.indice,
      motivo: `Parece un ${f.tipo}, distinto al resto de las fotos`,
    });
    return false;
  });

  // 2b) ¿Son del MISMO animal? Se descartan las fotos que no se parecen a las demás
  let similitudRef = new Map<number, number>();
  if (verificar && usadas.length > 1) {
    const r = filtrarMismoAnimal(usadas, umbralMismoAnimal);
    for (const x of r.rechazadas) {
      fotosDescartadas.push({
        indice: x.foto.indice,
        motivo: "No parece ser el mismo animal que las demás fotos",
        similitud: Number(x.similitud.toFixed(3)),
      });
    }
    usadas = r.aceptadas;
    similitudRef = r.similitudConReferencia;
  }
  fotosDescartadas.sort((a, b) => a.indice - b.indice);

  const pesos = usadas.map((f) => f.confianzaTipo);

  const resultado: ResultadoMultiple = {
    esAnimal: true,
    tipo: ANIMALES[tipoGanador],
    confianzaTipo: Number((pesos.reduce((a, b) => a + b, 0) / pesos.length).toFixed(3)),
    fotosAnalizadas: usadas.length,
    fotosDescartadas,
    porFoto: [],
  };

  // 3) Raza: promedio de las probabilidades de todas las fotos (solo perros y gatos)
  const esPerro = tipoGanador === "dog";
  const esGato = tipoGanador === "cat";
  const etiquetaMestiza = esPerro ? ETIQUETA_MESTIZO_PERRO : ETIQUETA_MESTIZO_GATO;
  let razaTopPorFoto: (string | undefined)[] = usadas.map(() => undefined);

  if (esPerro || esGato) {
    const rankingsRaza = usadas.map((f) => f.rankingRaza as Puntaje[]);
    const ranking = promediarPuntajes(rankingsRaza, pesos);
    const top = ranking[0];

    resultado.raza =
      top.etiqueta === etiquetaMestiza || top.score < UMBRAL_RAZA
        ? "mestizo / criollo / no identificada"
        : nombreRazaEs(top.etiqueta);
    resultado.razasProbables = ranking.slice(0, 3).map((r) => ({
      raza: nombreRazaEs(r.etiqueta),
      confianza: Number(r.score.toFixed(3)),
    }));
    if (debug) {
      resultado.top10 = ranking.slice(0, 10).map((r) => ({
        raza: nombreRazaEs(r.etiqueta),
        confianza: Number(r.score.toFixed(3)),
      }));
    }

    const topPorFoto = rankingsRaza.map((r) => r[0].etiqueta);
    razaTopPorFoto = topPorFoto.map(nombreRazaEs);
    const coinciden = topPorFoto.filter((e) => e === top.etiqueta).length;
    resultado.concordanciaRaza = Number((coinciden / usadas.length).toFixed(2));
  }

  // 4) Color: promedio de probabilidades
  const rankingsColor = usadas.map((f) => f.rankingColor);
  const colorFinal = promediarPuntajes(rankingsColor, pesos)[0];
  resultado.color = COLORES[colorFinal.etiqueta];
  resultado.confianzaColor = Number(colorFinal.score.toFixed(3));

  const colorTopPorFoto = rankingsColor.map((r) => r[0].etiqueta);
  const coincidenColor = colorTopPorFoto.filter((e) => e === colorFinal.etiqueta).length;
  resultado.concordanciaColor = Number((coincidenColor / usadas.length).toFixed(2));

  // 5) Detalle por foto y embeddings (uno por foto, para la búsqueda de perros perdidos)
  resultado.porFoto = usadas.map((f, i) => ({
    indice: f.indice,
    tipo: f.tipo,
    confianzaTipo: Number(f.confianzaTipo.toFixed(3)),
    cantidadAnimales: f.cantidadAnimales,
    razaTop: razaTopPorFoto[i],
    colorTop: COLORES[colorTopPorFoto[i]],
    similitudConReferencia: similitudRef.get(f.indice),
  }));

  if (conEmbedding) {
    resultado.embeddings = usadas.map((f) => ({
      indice: f.indice,
      embedding: f.embedding as number[],
    }));
  }

  return resultado;
}

// ---------------------------------------------------------------------
// Precarga (la usa server.ts al arrancar): carga los modelos y prepara las
// listas de razas/colores para que la primera foto no tenga que esperar.
// Si ya tienes una función así, no la agregues.
// ---------------------------------------------------------------------
export async function precargar(): Promise<void> {
  const models = await loadVisionModels();
  await obtenerClasificadores(models);
}
