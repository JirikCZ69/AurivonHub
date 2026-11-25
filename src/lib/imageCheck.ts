import sharp from 'sharp';
import fsp from 'fs/promises';
import { MAX_PHOTO_PIXELS } from '@/lib/publicPhoto';
import { UploadError } from '@/lib/uploads';

const FORMAT: Record<string, string[]> = { '.jpg': ['jpeg'], '.jpeg': ['jpeg'], '.png': ['png'], '.webp': ['webp'] };
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'heif']);
const HEAD_BYTES = 32;

/**
 * Soubor musí být opravdu fotka toho typu, jaký má příponu (SVG, HTML ani EXE přejmenované na .jpg neprojdou),
 * a nesmí mít nesmyslné rozměry (dekompresní bomba). HEIC z iPhonu knihovna číst neumí, kontroluje se podpis souboru.
 */
export async function assertPhoto(data: Buffer | string, ext: string, label = 'Soubor'): Promise<void> {
  const bad = new UploadError(`${label}: soubor není čitelná fotka (JPG, PNG, WebP nebo HEIC)`, 415);
  if (/^\.hei[cf]$/i.test(ext)) {
    const head = typeof data === 'string' ? await readHead(data) : data.subarray(0, HEAD_BYTES);
    if (head.length < 12 || head.toString('latin1', 4, 8) !== 'ftyp' || !HEIC_BRANDS.has(head.toString('latin1', 8, 12))) throw bad;
    return;
  }
  if (data.length === 0) throw bad;
  const meta = await sharp(data, { limitInputPixels: MAX_PHOTO_PIXELS }).metadata().catch(() => null);
  if (!meta?.width || !meta.height || !FORMAT[ext.toLowerCase()]?.includes(meta.format ?? '')) throw bad;
  if (meta.width * meta.height > MAX_PHOTO_PIXELS || (meta.pages ?? 1) > 1) throw new UploadError(`${label}: fotka má příliš mnoho bodů`, 413);
}

/** Začátek videa z iPhonu (MP4/MOV): první atom kontejneru. */
export function isVideoHead(head: Buffer): boolean {
  return head.length >= 8 && ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(head.toString('latin1', 4, 8));
}

export async function readHead(file: string): Promise<Buffer> {
  const fh = await fsp.open(file, 'r');
  try {
    const b = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await fh.read(b, 0, HEAD_BYTES, 0);
    return b.subarray(0, bytesRead);
  } finally { await fh.close(); }
}
