import sharp from "sharp";

const JPEG_QUALITY = 85;
const WEBP_QUALITY = 85;

const SUPPORTED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

/**
 * Re-encode an image to drop all metadata (EXIF/XMP/IPTC/GPS, thumbnails, ICC)
 * while keeping the decoded pixels. `sharp` strips metadata by default unless
 * `withMetadata()` is called. Static images are auto-rotated from their EXIF
 * orientation before the tag is removed; animated GIF/WebP frames are kept.
 */
export async function stripImageMetadata(buffer: Buffer, mimetype: string): Promise<Buffer> {
  if (!SUPPORTED_MIME_TYPES.has(mimetype)) {
    throw new Error(`Formato de imagen no soportado: ${mimetype}`);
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
