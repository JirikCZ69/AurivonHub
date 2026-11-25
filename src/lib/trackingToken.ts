import crypto from 'crypto';

/** Nový token zákaznické stránky /track (128 bitů). Dříve vydané kratší tokeny platí dál. */
export const newTrackingToken = () => crypto.randomBytes(16).toString('hex');

/** Fotky pro zákazníka: adresa vázaná na token (soubory v /uploads nejsou veřejné). HEIC prohlížeče neumí. */
export function trackPhotos<T extends { id: number; url_cesta: string; typ: string | null; orderIndex: number }>(token: string, photos: T[]) {
  return photos.filter(p => !/\.hei[cf]$/i.test(p.url_cesta))
    .map(p => ({ url_cesta: `/api/track/${token}/photo/${p.id}`, typ: p.typ, orderIndex: p.orderIndex }));
}
