import crypto from 'crypto';
import prisma from '@/lib/prisma';

/** Nový token zákaznické stránky /track (128 bitů). Dříve vydané kratší tokeny platí dál. */
export const newTrackingToken = () => crypto.randomBytes(16).toString('hex');

const TOKEN_RE = /^[a-f0-9]{16,64}$/;
const digest = (s: string) => crypto.createHash('sha256').update(s).digest();

/**
 * Zakázka podle tokenu z adresy. Porovnává se otisk v konstantním čase a vždy všechny zakázky,
 * takže doba odpovědi nic neprozradí o tom, jak velká část tokenu sedí.
 */
export async function findByTrackingToken(token: string): Promise<number | null> {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null;
  const rows = await prisma.zakazka.findMany({ where: { trackingToken: { not: null } }, select: { id: true, trackingToken: true } });
  const wanted = digest(token);
  let found: number | null = null;
  for (const r of rows) if (crypto.timingSafeEqual(digest(r.trackingToken!), wanted)) found = r.id;
  return found;
}

/** Zneplatní starý odkaz zákazníka a vydá nový. */
export async function rotateTrackingToken(orderId: number): Promise<string> {
  const token = newTrackingToken();
  await prisma.zakazka.update({ where: { id: orderId }, data: { trackingToken: token } });
  return token;
}

/** Fotky pro zákazníka: adresa vázaná na token (soubory v /uploads nejsou veřejné). HEIC prohlížeče neumí. */
export function trackPhotos<T extends { id: number; url_cesta: string; typ: string | null; orderIndex: number }>(token: string, photos: T[]) {
  return photos.filter(p => !/\.hei[cf]$/i.test(p.url_cesta))
    .map(p => ({ url_cesta: `/api/track/${token}/photo/${p.id}`, typ: p.typ, orderIndex: p.orderIndex }));
}
