import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';

export const PHOTO_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];
export const VIDEO_EXT = ['.mp4', '.mov', '.m4v'];
export const MAX_PHOTO_BYTES = 40 * 1024 * 1024;        // ProRAW/HEIC z iPhonu
export const MAX_VIDEO_BYTES = 30 * 1024 * 1024 * 1024; // 20 min 4K60 ≈ 10–25 GB

export class UploadError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

export function safeExtension(name: string, allowed: string[]): string {
  const ext = path.extname(name || '').toLowerCase();
  if (!allowed.includes(ext)) throw new UploadError(`Nepodporovaný typ souboru (${ext || 'bez přípony'}). Povolené: ${allowed.join(', ')}`, 415);
  return ext === '.jpeg' ? '.jpg' : ext;
}

export const randomName = (prefix: string, ext: string) =>
  `${prefix}_${Date.now()}_${crypto.randomBytes(8).toString('hex')}${ext}`;

/**
 * Streamuje tělo požadavku na disk (nic se nedrží celé v RAM), hlídá limit velikosti
 * a při chybě/přerušení po sobě smaže nedokončený soubor (.part → finální název až na konci).
 */
export async function streamBodyToFile(body: ReadableStream<Uint8Array> | null, dest: string, maxBytes: number): Promise<number> {
  if (!body) throw new UploadError('Prázdné tělo požadavku');
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const partPath = `${dest}.part`;
  let written = 0;

  const limiter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      written += chunk.length;
      if (written > maxBytes) cb(new UploadError(`Soubor překračuje limit ${Math.round(maxBytes / 1024 / 1024)} MB`, 413));
      else cb(null, chunk);
    },
  });

  try {
    await pipeline(Readable.fromWeb(body as import('stream/web').ReadableStream), limiter, fs.createWriteStream(partPath));
    if (written === 0) throw new UploadError('Soubor je prázdný');
    await fsp.rename(partPath, dest);
    return written;
  } catch (err) {
    await fsp.unlink(partPath).catch(() => {});
    throw err;
  }
}
