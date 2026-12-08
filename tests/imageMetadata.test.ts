import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { stripImageMetadata } from "../src/server/express/uploads/imageMetadata.ts";

async function jpegWithExif(): Promise<Buffer> {
  return sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .jpeg()
    .withExif({
      IFD0: {
        Make: "TestPhone",
        Model: "TestModel",
        Software: "TestSuite",
      },
    })
    .toBuffer();
}

describe("stripImageMetadata", () => {
  it("elimina el EXIF del JPEG y conserva formato y dimensiones", async () => {
    const input = await jpegWithExif();
    expect((await sharp(input).metadata()).exif).toBeDefined();

    const output = await stripImageMetadata(input, "image/jpeg");
    const metadata = await sharp(output).metadata();

    expect(metadata.format).toBe("jpeg");
    expect(metadata.width).toBe(8);
    expect(metadata.height).toBe(8);
    expect(metadata.exif).toBeUndefined();
    expect(output.includes(Buffer.from("Exif"))).toBe(false);
  });

  it("conserva el PNG y no le deja metadatos", async () => {
    const input = await sharp({
      create: { width: 4, height: 4, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const output = await stripImageMetadata(input, "image/png");
    const metadata = await sharp(output).metadata();

    expect(metadata.format).toBe("png");
    expect(metadata.hasAlpha).toBe(true);
    expect(metadata.exif).toBeUndefined();
  });

  it("rechaza un formato no soportado sin intentar decodificarlo", async () => {
    await expect(stripImageMetadata(Buffer.from("no importa"), "image/tiff")).rejects.toThrow(
      /no soportado/i,
    );
  });
});
