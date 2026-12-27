import sharp from "sharp";

export type Picture = { bytes: Buffer; mimeType: string };

/** Above this a picture takes long enough to download that a lighter copy is worth preparing. */
const comfortableBytes = 500 * 1024;

export function isLargePhoto(mimeType: string, byteSize: number): boolean {
  return mimeType === "image/jpeg" && byteSize >= 1_500_000;
}

/** GIF and SVG would lose animation or vectors; WebP and AVIF are already compact. */
export function mayHaveSmallerCopy(row: { mimeType: string; byteSize: number }): boolean {
  return row.byteSize > comfortableBytes && (row.mimeType === "image/png" || row.mimeType === "image/jpeg");
}

/** An animated PNG names its frames before the first picture data. */
function isAnimatedPng(bytes: Buffer): boolean {
  const frames = bytes.indexOf("acTL", 8, "latin1");
  return frames >= 0 && frames < bytes.indexOf("IDAT", 8, "latin1");
}

/** A lighter picture for readers, or the original when that is the better one. The stored file is never changed. */
export async function smallerPicture(original: Picture): Promise<Picture> {
  if (!mayHaveSmallerCopy({ mimeType: original.mimeType, byteSize: original.bytes.length })) return original;
  if (original.mimeType === "image/png" && isAnimatedPng(original.bytes)) return original;
  try {
    // The reader is at most 1280 CSS pixels wide. Keep more detail for PNG
    // screenshots and tall diagrams, without sending a full camera photo.
    const photo = original.mimeType === "image/jpeg";
    // Large JPEGs compete with the editor on first open. Keep the same pixel
    // dimensions and Lanczos filter for small print, compress the copy more.
    const largePhoto = isLargePhoto(original.mimeType, original.bytes.length);
    const bytes = await sharp(original.bytes, { limitInputPixels: 50_000_000 })
      // Applies the camera's orientation, which the copy no longer carries.
      .rotate()
      .resize({ width: photo ? 1280 : 1920, height: 2560, fit: "inside", withoutEnlargement: true })
      .webp({ quality: largePhoto ? 56 : photo ? 82 : 85, effort: largePhoto ? 1 : 2, smartSubsample: true })
      .toBuffer();
    return bytes.length < original.bytes.length * 0.8 ? { bytes, mimeType: "image/webp" } : original;
  } catch {
    return original;
  }
}
