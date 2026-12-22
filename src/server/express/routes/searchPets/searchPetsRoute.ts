import express, { type Request, type Response, type Router } from "express";
import multer from "multer";
import {
    MAX_FILE_SIZE_BYTES,
    UPLOAD_FIELD_MULTIPLE,
    validateImageInput,
} from "../../uploads/imageUpload.ts";
import { MAX_FILES_MULTIPLE, MAX_REQUEST_SIZE_BYTES_MULTIPLE } from "../../uploads/imageUpload.ts";
import { limitContentLength, uploadErrorMiddleware } from "../../uploads/middleware.ts";
import { logger } from "../../../../helpers/logger.ts";
import { attempt, Errors, toErrorResult } from "../../../../helpers/errors.ts";
import { analizarFotos, UMBRAL_MISMO_ANIMAL } from "../../services/analisys.ts";

import { prismaRepository } from "../../repositories/prismaRepository.ts";

const MAX_REQUEST_SIZE_BYTES_LOST_PET = MAX_REQUEST_SIZE_BYTES_MULTIPLE + 1024 * 1024;
const MAX_FILES_LOST_PET = MAX_FILES_MULTIPLE;

type ConsultaEmbedding = { indice: number; embedding: number[] };

const UMBRAL_ALTA = Number(process.env.UMBRAL_COINCIDENCIA_ALTA ?? 0.75);
const UMBRAL_MEDIA = Number(process.env.UMBRAL_COINCIDENCIA_MEDIA ?? UMBRAL_MISMO_ANIMAL);

function nivelDe(similitud: number): "alta" | "media" | "baja" {
    if (similitud >= UMBRAL_ALTA) return "alta";
    if (similitud >= UMBRAL_MEDIA) return "media";
    return "baja";
}

export type Coincidencia = {
    fotoBuscada: number; // posición de la foto que subiste (0 = la primera)
    similitud: number;
    fotoGuardada: { photoId: string; url: string }; // la foto de la mascota que más se le parece
};

export type MascotaParecida = {
    petId: string;
    nombre: string;
    color: string | null;
    raza: string | null;
    fotos: string[];
    similitud: number; // promedio, entre tus fotos, de su mejor coincidencia con esta mascota
    mejorSimilitud: number; // la mejor coincidencia individual
    nivel: "alta" | "media" | "baja";
    coincidencias: Coincidencia[]; // una por cada foto tuya: con cuál foto guardada se parece más
};

const uploadMultiple = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_SIZE_BYTES, files: MAX_FILES_LOST_PET },
});

/**
 * Crea una mascota perdida y sube sus fotos en una sola petición.
 * Si la subida falla, la mascota creada se elimina (rollback).
 *
 * `multipart/form-data`: campos `name`, `description`, `contact`, `color`,
 * `race`, `status` y de 1 a `MAX_FILES_LOST_PET` archivos en `files`.
 */
export const searchPetsRouter: Router = express.Router();

searchPetsRouter.post(
    "/",
    limitContentLength(
        MAX_REQUEST_SIZE_BYTES_LOST_PET,
        "La solicitud supera el tamaño máximo permitido",
    ),
    uploadMultiple.array(UPLOAD_FIELD_MULTIPLE, MAX_FILES_LOST_PET),
    async (request: Request, response: Response) => {
        const startedAt = Date.now();

        const files = (request.files as Express.Multer.File[] | undefined) ?? [];
        if (files.length === 0) {
            logger.log(
                `[lost-pet] rejected status=400 durationMs=${Date.now() - startedAt} reason=missing-files`,
            );
            response
                .status(400)
                .json({ error: `Debes enviar al menos una imagen en el campo "${UPLOAD_FIELD_MULTIPLE}"` });
            return;
        }
        const blobs: Blob[] = [];

        for (const [, file] of files.entries()) {
            const validation = validateImageInput({
                buffer: file.buffer,
                mimetype: file.mimetype,
                //idUser: input.idUser,
                //idPet: input.idPet,
            });
            if (!validation.ok) {
                logger.log(`[upload] rejected reason=${validation.error}`);
                return { ok: false, status: 400, error: validation.error };
            }
            blobs.push(new Blob([new Uint8Array(file.buffer)], { type: validation.mimetype }));
        }
        try {
            // 2. Analizar las fotos juntas: animal, y que todas sean del mismo (un embedding por foto)
            const analysis = await attempt(
                () => analizarFotos(blobs, { conEmbedding: true }),
                (cause) => Errors.upstream("No se pudieron analizar las imágenes", cause),
            );

            if (!analysis.esAnimal) {
                throw Errors.unprocessable("Las imágenes no contienen un animal");
            }

            const embeddings = analysis.embeddings ?? [];

            if (analysis.fotosDescartadas.length > 0 || embeddings.length === 0) {
                return {
                    ok: false,
                    status: 422,
                    error: "Todas las fotos deben ser del mismo animal",
                    skipped: analysis.fotosDescartadas.map((d) => ({
                        index: d.indice,
                        reason: d.motivo,
                        similarity: d.similitud,
                    })),
                };
            }

            // 3. Buscar en la base de datos
            const candidatos = await attempt(
                () => searchSimilarPets(embeddings),
                (cause) => Errors.internal("No se pudo realizar la búsqueda", cause),
            );

            logger.log(
                `[search] fotos=${embeddings.length} candidatos=${candidatos.length} top=${candidatos[0]?.similitud ?? "-"} durationMs=${Date.now() - startedAt}`,
            );

            response.status(201).json({
                ok: true,
                status: 200,
                body: {
                    fotosBuscadas: embeddings.length,
                    analisis: { tipo: analysis.tipo, raza: analysis.raza, color: analysis.color },
                    candidatos,
                },
            });


        } catch (error) {
            logger.error(`[search] failure durationMs=${Date.now() - startedAt}`, error);
            const errorRes = toErrorResult(error, "No se pudo realizar la búsqueda");
            response.status(errorRes.status).json(errorRes.error);
        }
    },
);

export async function searchSimilarPets(
    consultas: ConsultaEmbedding[],
    { limit = 5 }: { limit?: number } = {},
): Promise<MascotaParecida[]> {
    if (consultas.length === 0) return [];

    // 1) Por cada foto buscada: sus fotos guardadas más cercanas, quedándonos con la mejor de cada mascota
    const porMascota = new Map<
        string,
        Map<number, { similitud: number; photoId: string; url: string }>
    >();
    for (const consulta of consultas) {
        const cercanas = await prismaRepository.fotosMasCercanas(consulta.embedding);
        for (const foto of cercanas) {
            const mejoresDeLaMascota = porMascota.get(foto.petId) ?? new Map();
            const actual = mejoresDeLaMascota.get(consulta.indice);
            if (!actual || foto.similarity > actual.similitud) {
                mejoresDeLaMascota.set(consulta.indice, {
                    similitud: foto.similarity,
                    photoId: foto.photoId,
                    url: foto.url,
                });
            }
            porMascota.set(foto.petId, mejoresDeLaMascota);
        }
    }

    // 2) Puntaje de cada mascota: promedio de la mejor coincidencia de cada foto buscada.
    //    Si una foto tuya no tuvo ninguna coincidencia cercana con esa mascota, cuenta como 0.
    const ranking = [...porMascota.entries()]
        .map(([petId, mejores]) => {
            const coincidencias = [...mejores.entries()].sort((a, b) => a[0] - b[0]);
            const suma = coincidencias.reduce((acc, [, c]) => acc + c.similitud, 0);
            return {
                petId,
                coincidencias,
                promedio: suma / consultas.length,
                mejor: Math.max(...coincidencias.map(([, c]) => c.similitud)),
            };
        })
        .sort((a, b) => b.promedio - a.promedio || b.mejor - a.mejor)
        .slice(0, limit);

    if (ranking.length === 0) return [];

    // 3) Datos de las mascotas (sin el contacto del dueño)
    const petIds = ranking.map((r) => r.petId);

    const mascotas = await prismaRepository.findPetResumenByIds(petIds);

    return ranking.flatMap((r) => {
        const m = mascotas.find((x) => x.id === r.petId);
        if (!m) return [];
        return [
            {
                petId: m.id,
                nombre: m.name,
                color: m.color,
                raza: m.race,
                fotos: m.photos.map((f) => f.url),
                similitud: Number(r.promedio.toFixed(3)),
                mejorSimilitud: Number(r.mejor.toFixed(3)),
                nivel: nivelDe(r.promedio),
                coincidencias: r.coincidencias.map(([indice, c]) => ({
                    fotoBuscada: indice,
                    similitud: Number(c.similitud.toFixed(3)),
                    fotoGuardada: { photoId: c.photoId, url: c.url },
                })),
            },
        ];
    });
}
searchPetsRouter.use(uploadErrorMiddleware);