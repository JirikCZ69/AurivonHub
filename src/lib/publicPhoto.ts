import fs from 'fs/promises';
import sharp from 'sharp';

/** Nejvíc bodů, kolik se u fotky dekóduje (48Mpx iPhone + rezerva); ochrana proti dekompresní bombě. */
export const MAX_PHOTO_PIXELS = 64_000_000;

const cache = new Map<string, Buffer>();
const MAX_CACHED = 60;

/** JPEG bez EXIF, GPS a dalších metadat, otočený podle EXIF a zmenšený. Posledních pár výsledků drží v paměti. */
export async function publicJpeg(file: string, size: number): Promise<Buffer> {
  const { mtimeMs } = await fs.stat(file);
  const key = `${file}|${mtimeMs}|${size}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const data = await sharp(await fs.readFile(file), { limitInputPixels: MAX_PHOTO_PIXELS })
    .rotate().resize(size, size, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
  cache.set(key, data);
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value as string);
  return data;
}
