import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import prisma from '@/lib/prisma';
import { DELETE, PATCH } from '@/app/api/social/assets/route';

const url = 'http://localhost/api/social/assets';
const patch = (body: unknown) => PATCH(new NextRequest(url, { method: 'PATCH', body: JSON.stringify(body) }));
const del = (id: number) => DELETE(new NextRequest(`${url}?id=${id}`, { method: 'DELETE' }));
const order = () => prisma.zakazka.create({ data: { znacka: 'Omega', stav: 'Přijato', zakaznik: { create: { jmeno: 'Test' } } } as never });
const asset = async (stav: string, zakazka_id?: number) => prisma.marketingAsset.create({
  data: { zakazka_id: zakazka_id ?? (await order()).id, faze: 'SERVIS', typ: 'CAROUSEL', stav, hook_index: 0, schvaleno_kdy: new Date(Date.now() + 9e6) } as never,
});

describe('naplánované příspěvky', () => {
  it('naplánovaný jde smazat', async () => {
    const a = await asset('SCHEDULED');
    expect((await del(a.id)).status).toBe(200);
    expect(await prisma.marketingAsset.findUnique({ where: { id: a.id } })).toBeNull();
  });
  it('publikovaný a právě odesílaný smazat nejde', async () => {
    for (const stav of ['PUBLISHED', 'PUBLISHING']) expect((await del((await asset(stav)).id)).status).toBe(409);
  });
  it('zrušení plánu vrátí návrh bez času', async () => {
    const a = await asset('SCHEDULED');
    expect((await patch({ id: a.id, stav: 'READY_FOR_REVIEW' })).status).toBe(200);
    const r = await prisma.marketingAsset.findUniqueOrThrow({ where: { id: a.id } });
    expect([r.stav, r.schvaleno_kdy]).toEqual(['READY_FOR_REVIEW', null]);
  });
});

describe('fotky do postu', () => {
  const pick = async (exts: string[]) => {
    const o = await order();
    const ids: number[] = [];
    for (const [i, e] of exts.entries()) ids.push((await prisma.fotka.create({ data: { zakazka_id: o.id, url_cesta: `/uploads/orders/${o.id}/f${i}.${e}`, typ: 'detail', orderIndex: i } as never })).id);
    return (await patch({ id: (await asset('READY_FOR_REVIEW', o.id)).id, photoIds: ids })).status;
  };
  it('PNG, WebP a JPG projdou', async () => expect(await pick(['png', 'webp', 'jpg'])).toBe(200));
  it('HEIC neprojde', async () => expect(await pick(['heic', 'jpg'])).toBe(400));
});
