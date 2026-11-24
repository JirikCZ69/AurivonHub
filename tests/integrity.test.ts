import { beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import prisma from '@/lib/prisma';
import { realizedIncome, round2, saleIncomeCzk, totalCost } from '@/lib/orderFinance';
import { canTransition } from '@/lib/orderStates';
import { nextPhotoSlot } from '@/lib/photoSlot';
import { buildProtocolHtml } from '@/lib/protocol';
import { PartCreateSchema } from '@/lib/zodSchemas';
import { copyToDraft, decideOffer, discardOffer, itemsTotal, OfferError, publicOffer, saveDraft, sendDraft } from '@/lib/offers';
import { PUT as orderPut } from '@/app/api/orders/[id]/route';
import { POST as orderPost } from '@/app/api/orders/route';
import { GET as stats } from '@/app/api/stats/route';

vi.mock('@/lib/customerTexts', async orig => ({ ...(await orig<typeof import('@/lib/customerTexts')>()), schedulePolish: () => {} }));

const req = (method: string, body: unknown) => new Request('http://localhost/x', { method, body: JSON.stringify(body) });
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
const order = (data: Record<string, unknown> = {}) =>
  prisma.zakazka.create({ data: { znacka: 'Prim', model: 'Peníze', stav: 'Přijato', zakaznik: { create: { jmeno: 'Testovací Osoba' } }, ...data } as never });

beforeAll(() => {
  for (const d of ['assets/js', 'assets/data', 'assets/img/watches']) fs.mkdirSync(path.join(process.env.TEST_DIR!, 'web', d), { recursive: true });
});

describe('peníze', () => {
  it('zaokrouhlení nehromadí chyby', () => expect(round2(0.1 + 0.2)).toBe(0.3));
  it('náklady = nákup + díly + ostatní', () =>
    expect(totalCost({ nakupni_cena: 1000.1, naklady_ostatni: 0.2, dily: [{ cena_kus_zapoctena: 33.33, mnozstvi: 3 }, { cena_kus_zapoctena: null, mnozstvi: 1 }] })).toBe(1100.29));
  it('prodej v eurech bez kurzu nemá příjem', () => expect(saleIncomeCzk({ prodano_za: 100, prodano_mena: 'EUR', prodano_kurz: null })).toBeNull());
  it('prodej v eurech odečte poplatky a přepočte', () => expect(saleIncomeCzk({ prodano_za: 100, prodano_mena: 'EUR', prodano_kurz: 25, poplatky: 20 })).toBe(2000));
  it('hotový flip není tržba, předaný servis je', () => {
    expect(realizedIncome({ stav: 'Hotovo', typ_zakazky: 'Flip', cena_odhad: 5000 })).toBeNull();
    expect(realizedIncome({ stav: 'Předáno', typ_zakazky: 'Oprava', cena_odhad: 5000 })).toBe(5000);
  });
  it('dashboard nepočítá neprodaný flip', async () => {
    await order({ stav: 'Hotovo', typ_zakazky: 'Flip', cena_odhad: 90000, dokonceno_kdy: new Date() });
    expect((await (await stats()).json()).revenue).toBeLessThan(90000);
  });
  it('součet nabídky', () => expect(itemsTotal([{ typ: 'dil', popis: 'x', mnozstvi: 3, cena_kus: 33.335 }])).toBe(100.01));
});

describe('uložení zakázky', () => {
  it('odpověď obsahuje zákazníka i díly (jinak zmizí z obrazovky)', async () => {
    const o = await order();
    const body = await (await orderPut(req('PUT', { kalibr: '66.4' }), ctx(o.id))).json();
    expect(body.zakaznik.jmeno).toBe('Testovací Osoba');
    expect(body.dily).toEqual([]);
  });
  it('částečné uložení nepřepíše ostatní údaje', async () => {
    const o = await order({ kalibr: '50', cena_odhad: 1200 });
    await orderPut(req('PUT', { model: 'Nový' }), ctx(o.id));
    const r = await prisma.zakazka.findUniqueOrThrow({ where: { id: o.id } });
    expect([r.kalibr, r.cena_odhad, r.model]).toEqual(['50', 1200, 'Nový']);
  });
  it('prázdné datum znamená bez data', async () => {
    const o = await order({ deadline: new Date() });
    expect((await orderPut(req('PUT', { deadline: '', prijato_kdy: '' }), ctx(o.id))).status).toBe(200);
    expect((await prisma.zakazka.findUniqueOrThrow({ where: { id: o.id } })).deadline).toBeNull();
  });
  it('záporná cena neprojde', async () => expect((await orderPut(req('PUT', { cena_odhad: -1 }), ctx((await order()).id))).status).toBe(400));
  it('rovnou předaná zakázka dostane datum dokončení', async () => {
    const o = await order({ stav: 'Opravuje se' });
    await orderPut(req('PUT', { stav: 'Předáno' }), ctx(o.id));
    expect((await prisma.zakazka.findUniqueOrThrow({ where: { id: o.id } })).dokonceno_kdy).not.toBeNull();
  });
  it('prodat jde jen z „Na prodej“ a prodané se nevrací', () => {
    expect(canTransition('Hotovo', 'Prodano').ok).toBe(false);
    expect(canTransition('Na prodej', 'Prodano').ok).toBe(true);
    expect(canTransition('Prodano', 'Hotovo').ok).toBe(false);
  });
  it('novou zakázku nejde založit jako prodanou', async () =>
    expect((await orderPost(req('POST', { znacka: 'Prim', zakaznik_jmeno: 'Test', stav: 'Prodáno' }))).status).toBe(409));
});

it('pořadí fotek po smazání nekoliduje a role se nezdvojí', async () => {
  const o = await order();
  for (const [orderIndex, typ] of [[0, 'titulni'], [1, 'cifernik'], [2, 'strojek']] as const) await prisma.fotka.create({ data: { zakazka_id: o.id, url_cesta: '/x.jpg', orderIndex, typ } });
  await prisma.fotka.deleteMany({ where: { zakazka_id: o.id, typ: 'cifernik' } });
  expect(await nextPhotoSlot(o.id)).toEqual({ orderIndex: 3, typ: 'detail' });
});

describe('nabídky', () => {
  const items = { polozky: [{ typ: 'prace', popis: 'Servis', mnozstvi: 1, cena_kus: 1500 }] };
  it('rozpracovaný koncept se kopií nepřepíše', async () => {
    const o = await order();
    const sent = await sendDraft(o.id, (await saveDraft(o.id, items)).id);
    await copyToDraft(o.id, sent.id);
    await expect(copyToDraft(o.id, sent.id)).rejects.toThrow(OfferError);
  });
  it('odeslanou nabídku nejde smazat, jen stáhnout', async () => {
    const o = await order();
    const sent = await sendDraft(o.id, (await saveDraft(o.id, items)).id);
    await discardOffer(o.id, sent.id);
    expect((await prisma.nabidka.findUniqueOrThrow({ where: { id: sent.id } })).stav).toBe('ZRUSENO');
  });
  it('dvojí schválení projde jednou a u předané zakázky vůbec', async () => {
    for (const closed of [false, true]) {
      const token = (closed ? 'd' : 'c').repeat(32);
      const o = await order({ trackingToken: token });
      await sendDraft(o.id, (await saveDraft(o.id, items)).id);
      const pub = (await publicOffer(o.id))!;
      if (closed) await prisma.zakazka.update({ where: { id: o.id }, data: { stav: 'Předáno' } });
      const go = () => decideOffer(token, { offerId: pub.id, verze: pub.verze, hash: pub.hash, decisionToken: pub.decisionToken, decision: 'approve' }, { ip: '-', ua: '-' });
      const res = await Promise.allSettled([go(), go()]);
      expect(res.filter(r => r.status === 'fulfilled')).toHaveLength(closed ? 0 : 1);
    }
  });
});

describe('servisní záznam', () => {
  const html = async (extra: Record<string, unknown>) => buildProtocolHtml({ ...(await order({ stav: 'Hotovo', dokonceno_kdy: new Date(), ...extra })), zaznamy: [{ nazev: 'Demontáž' }, { nazev: 'Servis' }] } as never, 'cs');
  it('z „Demontáž“ nevznikne montáž a ze „Servis“ seřízení', async () => {
    const h = await html({});
    expect(h).toContain('Strojek jsme opatrně rozebrali');
    expect(h).not.toContain('znovu složili');
    expect(h).not.toContain('Seřídili jsme je');
  });
  it('automatu neradí ranní natahování', async () => {
    expect(await html({ kalibr: '7S26' })).not.toContain('Každé ráno');
    expect(await html({ kalibr: '66' })).toContain('Každé ráno');
  });
});

it('díl: čárka, nula a prázdno', () => {
  const p = PartCreateSchema.parse({ nazev: ' Osa ', skladem: '2', min_limit: '', nakupni_cena: '0', prodejni_cena: '12,5' });
  expect([p.nazev, p.skladem, p.min_limit, p.nakupni_cena, p.prodejni_cena]).toEqual(['Osa', 2, null, 0, 12.5]);
  expect(PartCreateSchema.safeParse({ nazev: 'x', skladem: -1 }).success).toBe(false);
  expect(PartCreateSchema.safeParse({ nazev: 'x', skladem: '1.5' }).success).toBe(false);
});
