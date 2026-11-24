import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { describe, expect, it, vi, beforeAll } from 'vitest';
import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { filesToDelete, type CleanupAsset } from '@/lib/storageRotation';
import { publishWebPhoto, syncToWeb } from '@/lib/eshopSync';
import { runStartupSweeper } from '@/lib/startupSweeper';
import { ORDER_STATES, TRACK_STEP } from '@/lib/orderStates';
import { GET as trackGet } from '@/app/api/track/[token]/route';
import { DELETE as orderDelete, PUT as orderPut } from '@/app/api/orders/[id]/route';
import { POST as assign } from '@/app/api/inventory/assign/route';
import { PATCH as assetPatch } from '@/app/api/social/assets/route';
import { PUT as tgPut } from '@/app/api/agent/timegrapher/route';

vi.mock('@/lib/customerTexts', async orig => ({ ...(await orig<typeof import('@/lib/customerTexts')>()), schedulePolish: () => {} }));

const dir = process.env.TEST_DIR!;
const web = path.join(dir, 'web');
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
const json = (method: string, body: unknown) => new Request('http://localhost/x', { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

async function order(data: Record<string, unknown> = {}) {
  return prisma.zakazka.create({ data: { znacka: 'Prim', model: 'Test', stav: 'Přijato', zakaznik: { create: { jmeno: 'Testovací Osoba' } }, ...data } as never });
}

beforeAll(() => {
  for (const d of ['assets/js', 'assets/data', 'assets/img/watches']) fs.mkdirSync(path.join(web, d), { recursive: true });
});

describe('úklid po publikaci reelu', () => {
  const reel = (id: number, ids: number[] | null): CleanupAsset => ({ id, zakazka_id: 1, typ: 'REEL', zaznam_id: null, natoceni_json: ids ? JSON.stringify(ids) : null, video_cesta: 'x.mp4' });
  const files = [5, 6, 7].map(z => ({ id: z, zaznam_id: z, stav: z === 7 ? 'UPLOADING' : 'READY', cesta: `${z}.mov`, proxy_cesta: null }));
  it('maže jen natáčení publikovaného reelu', () => expect(filesToDelete(reel(1, [5]), [], files).map(f => f.id)).toEqual([5]));
  it('nechá natáčení, která potřebuje jiný reel', () => expect(filesToDelete(reel(1, [5, 6]), [reel(2, [6])], files).map(f => f.id)).toEqual([5]));
  it('nechá rozdělané nahrávání', () => expect(filesToDelete(reel(1, [7]), [], files)).toEqual([]));
  it('při reelu bez určených natáčení nesmaže nic', () => expect(filesToDelete(reel(1, [5]), [reel(2, null)], files)).toEqual([]));
});

describe('zákaznická stránka', () => {
  it('každý stav má krok', () => ORDER_STATES.forEach(s => expect(TRACK_STEP[s]).toBeGreaterThan(0)));
  it('předaná zakázka je na konci', async () => {
    const o = await order({ stav: 'Předáno', trackingToken: 'a'.repeat(32) });
    const res = await trackGet(new Request('http://x'), { params: Promise.resolve({ token: o.trackingToken! }) });
    expect((await res.json()).currentStep).toBe(5);
  });
  it('číslo zakázky nestačí', async () => {
    const res = await trackGet(new Request('http://x'), { params: Promise.resolve({ token: '1' }) });
    expect(res.status).toBe(404);
  });
});

describe('katalog pro Web', () => {
  it('neobsahuje osobní údaje, tokeny ani výrobní čísla a smaže starý tracking', async () => {
    await order({ stav: 'Na prodej', model: 'Katalog', serial_number: 'SN-TAJNE', eshop_rok: '1970' });
    const legacy = path.join(web, 'assets/data/tracking.json');
    fs.writeFileSync(legacy, '[]');
    expect((await syncToWeb()).success).toBe(true);
    expect(fs.existsSync(legacy)).toBe(false);
    const text = fs.readFileSync(path.join(web, 'assets/data/inventory.json'), 'utf-8');
    expect(text).toContain('1970');
    for (const bad of ['SN-TAJNE', 'Testovací Osoba', 'a'.repeat(32)]) expect(text).not.toContain(bad);
  });
  it('fotka pro web nemá EXIF a po změně originálu se vyrobí znovu', async () => {
    const src = path.join(dir, 'src.jpg');
    const out = path.join(web, 'assets/img/watches/watch_999.jpg');
    await sharp({ create: { width: 60, height: 40, channels: 3, background: '#123' } }).withExif({ IFD3: { GPSLatitudeRef: 'N' } }).jpeg().toFile(src);
    expect((await sharp(src).metadata()).exif).toBeDefined();
    const v1 = await publishWebPhoto(src, out);
    expect((await sharp(fs.readFileSync(out)).metadata()).exif).toBeUndefined();
    fs.utimesSync(src, new Date(), new Date(Date.now() + 5000));
    expect(await publishWebPhoto(src, out)).not.toBe(v1);
  });
});

describe('díly a mazání zakázky', () => {
  it('smazání vrátí díly na sklad', async () => {
    const o = await order();
    const dil = await prisma.dil.create({ data: { nazev: 'Pružina', skladem: 3, nakupni_cena: 100 } as never });
    expect((await assign(json('POST', { partId: dil.id, orderId: o.id, quantity: 2 }))).status).toBe(200);
    expect((await orderDelete(json('DELETE', {}), ctx(o.id))).status).toBe(200);
    expect((await prisma.dil.findUniqueOrThrow({ where: { id: dil.id } })).skladem).toBe(3);
  });
  it('smazání hotové zakázky díly nevrací (jsou už v hodinkách)', async () => {
    const o = await order();
    const dil = await prisma.dil.create({ data: { nazev: 'Těsnění', skladem: 3 } as never });
    await assign(json('POST', { partId: dil.id, orderId: o.id, quantity: 1 }));
    await prisma.zakazka.update({ where: { id: o.id }, data: { stav: 'Hotovo' } });
    expect((await orderDelete(json('DELETE', {}), ctx(o.id))).status).toBe(200);
    expect((await prisma.dil.findUniqueOrThrow({ where: { id: dil.id } })).skladem).toBe(2);
  });
  it('souběžné vydání nepošle sklad do mínusu', async () => {
    const o = await order();
    const dil = await prisma.dil.create({ data: { nazev: 'Osa', skladem: 1 } as never });
    const res = await Promise.all([1, 2, 3].map(() => assign(json('POST', { partId: dil.id, orderId: o.id, quantity: 1 }))));
    expect(res.filter(r => r.status === 200)).toHaveLength(1);
    expect((await prisma.dil.findUniqueOrThrow({ where: { id: dil.id } })).skladem).toBe(0);
  });
  it('zakázku se živým inzerátem smazat nejde', async () => {
    const a = await order({ ebay_stav: 'PUBLISHED', ebayItemId: 'item-1' });
    const b = await order({ aukro_vystaveno: true });
    for (const o of [a, b]) expect((await orderDelete(json('DELETE', {}), ctx(o.id))).status).toBe(409);
  });
  it('přepnutí na Flip a zpět zachová odkaz zákazníka', async () => {
    const o = await order({ trackingToken: 'b'.repeat(32), typ_zakazky: 'Oprava' });
    await orderPut(json('PUT', { typ_zakazky: 'Flip' }), ctx(o.id));
    await orderPut(json('PUT', { typ_zakazky: 'Oprava' }), ctx(o.id));
    expect((await prisma.zakazka.findUniqueOrThrow({ where: { id: o.id } })).trackingToken).toBe('b'.repeat(32));
  });
});

describe('publikace', () => {
  const asset = (o: { id: number }, stav: string) => prisma.marketingAsset.create({ data: { zakazka_id: o.id, faze: 'SERVIS', typ: 'REEL', stav, titulek: 'starý', meta_media_id: 'kontejner' } });
  const patch = (body: unknown) => assetPatch(new NextRequest('http://x', { method: 'PATCH', body: JSON.stringify(body) }));
  it('publikovaný podklad nejde vrátit do oběhu', async () => {
    const a = await asset(await order(), 'PUBLISHED');
    expect((await patch({ id: a.id, stav: 'READY_FOR_REVIEW' })).status).toBe(409);
  });
  it('změna popisku zahodí připravený kontejner', async () => {
    const a = await asset(await order(), 'READY_FOR_REVIEW');
    expect((await patch({ id: a.id, titulek: 'nový' })).status).toBe(200);
    expect((await prisma.marketingAsset.findUniqueOrThrow({ where: { id: a.id } })).meta_media_id).toBeNull();
  });
  it('ruční úklid nesáhne na živou úlohu, start ano', async () => {
    const o = await order({ ebay_stav: 'PUBLISHING' });
    const a = await asset(o, 'PUBLISHING');
    const stav = async () => (await prisma.marketingAsset.findUniqueOrThrow({ where: { id: a.id } })).stav;
    await runStartupSweeper({ minAgeMs: 3600_000 });
    expect(await stav()).toBe('PUBLISHING');
    await runStartupSweeper();
    expect(await stav()).toBe('FAILED');
    expect((await prisma.zakazka.findUniqueOrThrow({ where: { id: o.id } })).ebay_stav).toBe('ERROR');
  });
});

it('timegrapher: výstup se při obou klíčích nezamění za vstup', async () => {
  const o = await order();
  await tgPut(json('PUT', { orderId: o.id, timegrapher_in: { DU: { d: '99' } }, timegrapher_out: { DU: { d: '2' } } }));
  expect(JSON.parse((await prisma.zakazka.findUniqueOrThrow({ where: { id: o.id } })).timegrapher_out!).DU.d).toBe('2');
});
