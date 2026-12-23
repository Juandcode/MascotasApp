import decodeHeic from "heic-decode";
import sharp from "sharp";

const JPEG_QUALITY = 85;
const WEBP_QUALITY = 85;

const SUPPORTED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
]);

const OUTPUT_FORMATS: Readonly<Record<string, { mimetype: string; extension: string }>> = {
  "image/jpeg": { mimetype: "image/jpeg", extension: ".jpg" },
  "image/png": { mimetype: "image/png", extension: ".png" },
  "image/webp": { mimetype: "image/webp", extension: ".webp" },
  "image/gif": { mimetype: "image/gif", extension: ".gif" },
  // `sharp`'s prebuilt binaries decode/encode AVIF but not HEIC, so HEIC is
  // decoded to raw pixels and stored as JPEG after dropping its metadata.
  "image/heic": { mimetype: "image/jpeg", extension: ".jpg" },
};

export type SanitizedImage = {
  buffer: Buffer;
  mimetype: string;
  extension: string;
};

async function heicToJpeg(buffer: Buffer): Promise<Buffer> {
  const decoded = await decodeHeic({ buffer });
  const pixels = Buffer.from(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength);

  return sharp(pixels, {
    raw: { width: decoded.width, height: decoded.height, channels: 4 },
  })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();
}

/**
 * Re-encode an image to drop all metadata (EXIF/XMP/IPTC/GPS, thumbnails, ICC)
 * while keeping the decoded pixels. `sharp` strips metadata by default unless
 * `withMetadata()` is called. Static images are auto-rotated from their EXIF
 * orientation before the tag is removed; animated GIF/WebP frames are kept.
 * HEIC images are decoded and returned as JPEG because the prebuilt `sharp`
 * binary cannot encode HEIC.
 */
export async function stripImageMetadata(buffer: Buffer, mimetype: string): Promise<Buffer> {
  if (!SUPPORTED_MIME_TYPES.has(mimetype)) {
    throw new Error(`Formato de imagen no soportado: ${mimetype}`);
  }

  if (mimetype === "image/heic") {
    return heicToJpeg(buffer);
  }

  const image = sharp(buffer, { animated: true });
  const metadata = await image.metadata();
  const pipeline = (metadata.pages ?? 1) > 1 ? image : image.rotate();

  switch (mimetype) {
    case "image/jpeg":
      return pipeline.jpeg({ quality: JPEG_QUALITY }).toBuffer();
    case "image/png":
      return pipeline.png({ compressionLevel: 8 }).toBuffer();
    case "image/webp":
      return pipeline.webp({ quality: WEBP_QUALITY }).toBuffer();
    case "image/gif":
      return pipeline.gif().toBuffer();
    default:
      throw new Error(`Formato de imagen no soportado: ${mimetype}`);
  }
}

/**
 * Strips metadata and reports the final format. HEIC input becomes JPEG, so
 * callers must use the returned mimetype and extension for analysis/storage.
 */
export async function sanitizeImage(buffer: Buffer, mimetype: string): Promise<SanitizedImage> {
  const output = OUTPUT_FORMATS[mimetype];
  if (!output) {
    throw new Error(`Formato de imagen no soportado: ${mimetype}`);
  }

  const sanitized = await stripImageMetadata(buffer, mimetype);
  return { buffer: sanitized, ...output };
}
