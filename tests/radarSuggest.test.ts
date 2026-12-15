/**
 * Watch Radar fáze 5 — navržené značky, „Koupil jsem" (Flip zakázka), odhad vs. skutečnost, položka v ranním briefu.
 * Jen DB a čisté funkce: síť ani Gemini se nevolají.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '@/lib/prisma';

vi.mock('@/lib/customerTexts', async orig => ({ ...(await orig<typeof import('@/lib/customerTexts')>()), schedulePolish: vi.fn() }));

import { aukroBuyerFee } from '@/lib/radar/normalize';
import { suggestBrands, type SuggestInput } from '@/lib/radar/suggest';
import type { Assume, Comp } from '@/lib/radar/valuation';
import { RadarBuyError, orderFields, radarBought, radarPurchaseAccuracy } from '@/lib/radar/bought';
import { POST as koupenoPOST } from '@/app/api/radar/koupeno/route';
import { GET as orderGET } from '@/app/api/orders/[id]/route';
import { buildBrief } from '@/lib/morningBrief';

const NOW = new Date('2026-12-20T12:00:00Z');
const DAY = 86400_000;
const A: Assume = { servis: 800, poplatkyPct: 12, cilZisk: 1000, rezervaPct: 10, limitCzk: 3000 };
const c = (cena: number, o: Partial<Comp> = {}): Comp => ({ znacka: 'prim', rada: 'sport', kalibr: null, strojek: 'RUCNI', cena, kdy: new Date('2026-12-10'), zdroj: 'AUKRO', ...o });
const input = (o: Partial<SuggestInput>): SuggestInput => ({ sold: [], buys: [], offers: [], candidates: [], outcomes: [], shipCzk: 80, since: new Date('2026-12-01'), ...o });
const many = (n: number, cena: number, o: Partial<Comp> = {}) => Array.from({ length: n }, (_, i) => c(cena + (i % 3) * 50, o));

describe('navržené značky (výpočet)', () => {
  it('dost dat a zisk nad cílem → vyplatí se; nákup z Aukra = konečná cena + poštovné + poplatek', () => {
    const [prim] = suggestBrands(input({ sold: many(8, 4000), buys: many(5, 300) }), A, ['prim'], NOW);
    expect(prim.verdikt).toBe('NAVRH');
    expect(prim.jistota).toBe('dobra');
    expect(prim.sledovana).toBe(true);
    expect(prim.nakup).toMatchObject({ zdroj: 'prodeje', pocet: 5 });
    expect(prim.nakup!.stred).toBe(Math.round(350 + 80 + aukroBuyerFee(350)));
    expect(prim.zisk!.stredni).toBeGreaterThan(1000);
    expect(prim.duvod).toMatch(/po opravě obvykle .* → zisk/);
  });

  it('stejná čísla z pár kusů → jen „slibné"; pomalý prodej → malá marže', () => {
    expect(suggestBrands(input({ sold: many(2, 4000), buys: many(2, 300) }), A, [], NOW)[0].verdikt).toBe('SLIBNE');
    const slow = suggestBrands(input({
      sold: many(8, 4000), buys: many(5, 300),
      outcomes: [true, false, false, false, false, false].map(p => ({ znacka: 'prim', rada: 'sport', prodano: p })),
    }), A, [], NOW)[0];
    expect(slow.verdikt).toBe('TENKE');
    expect(slow.duvod).toContain('prodá se jen 1 z 6');
  });

  it('prodělek → nevyplatí se; bez prodejů → málo dat s tím, co chybí', () => {
    const loss = suggestBrands(input({ sold: many(8, 1500), buys: many(5, 900) }), A, [], NOW)[0];
    expect(loss.verdikt).toBe('NEVYPLATI');
    expect(loss.zisk!.stredni).toBeLessThan(0);
    const thin = suggestBrands(input({ buys: many(3, 300), candidates: [{ znacka: 'prim', rada: 'sport', verdikt: 'MALO_DAT', prvni: NOW }] }), A, [], NOW)[0];
    expect(thin.verdikt).toBe('MALO_DAT');
    expect(thin.duvod).toContain('žádný prodaný funkční kus');
    expect(thin.zisk).toBeNull();
  });

  it('v mediánu prodělek, ale levné kusy chodí pravidelně → slibné s počtem za týden', () => {
    // Prodej po opravě ~3000, nefunkční obvykle 1500 (prodělek), ale 4 z 12 aukcí skončily za 100 Kč.
    const buys = [...many(8, 1500), ...many(4, 100)];
    const z = suggestBrands(input({ sold: many(8, 3000), buys }), A, [], NOW)[0];
    expect(z.verdikt).toBe('SLIBNE');
    expect(z.levne!.pocet).toBe(4);
    expect(z.levne!.zaTyden).toBeCloseTo(4 / (19.5 / 7), 1);
    expect(z.duvod).toMatch(/ks týdně skončí do/);
    // Jen jeden levný kus za skoro 3 týdny → zůstane „nevyplatí se", jen s poznámkou.
    const rare = suggestBrands(input({ sold: many(8, 3000), buys: [...many(8, 1500), c(100)] }), A, [], NOW)[0];
    expect(rare.verdikt).toBe('NEVYPLATI');
    expect(rare.duvod).toContain('skončilo 1 z 9 aukcí');
  });

  it('bez prodaných nefunkčních kusů → levnější čtvrtina nabídek Kup teď', () => {
    const offers = [500, 600, 700, 800, 2000, 2500, 3000, 3500].map(cena => ({ znacka: 'prim', rada: 'sport', cena, kdy: NOW }));
    const [prim] = suggestBrands(input({ sold: many(8, 4000), offers }), A, [], NOW);
    expect(prim.nakup!.zdroj).toBe('nabidky');
    expect(prim.nakup!.stred).toBeLessThan(1000); // medián by byl ~1 400
    expect(prim.duvod).toContain('levnější čtvrtiny');
  });

  it('prestižní řada se do značky nepočítá, má vlastní řádek', () => {
    const sold = [...many(4, 2000, { znacka: 'seiko', rada: null }), ...many(3, 9000, { znacka: 'seiko', rada: 'king seiko' })];
    const [seiko] = suggestBrands(input({ sold, buys: many(3, 400, { znacka: 'seiko', rada: null }) }), A, [], NOW);
    expect(seiko.prodej!.stred).toBeLessThan(2500);
    expect(seiko.rady.map(r => r.rada)).toContain('king seiko');
    expect(seiko.rady.find(r => r.rada === 'king seiko')!.prodej!.stred).toBeGreaterThan(8000);
  });

  it('nabídka: „Mimo" se nepočítá; přírůstek za týden až od 2. dne sběru (první průchod není přírůstek)', () => {
    const cand = (verdikt: string, daysAgo: number) => ({ znacka: 'prim', rada: 'sport', verdikt, prvni: new Date(NOW.getTime() - daysAgo * DAY) });
    const candidates = [cand('VYHODNE', 1), cand('NA_HRANE', 2), cand('MIMO', 1), cand('NEVYHODNE', 9)];
    const fresh = suggestBrands(input({ sold: many(2, 4000), candidates, since: new Date(NOW.getTime() - 1.5 * DAY) }), A, [], NOW)[0];
    expect(fresh.nabidka).toEqual({ aktivni: 3, doporucene: 2, zaTyden: null });
    const later = suggestBrands(input({ sold: many(2, 4000), candidates, since: new Date(NOW.getTime() - 30 * DAY) }), A, [], NOW)[0];
    expect(later.nabidka.zaTyden).toBe(2);
  });
});

// ── DB: Koupil jsem → Flip zakázka ──────────────────────────────────────

let n = 0;
const listing = (o: Record<string, unknown> = {}) => prisma.radarNabidka.create({
  data: {
    zdroj: 'AUKRO', externi_id: `s${++n}`, url: `https://aukro.cz/hodinky-${n}`, sekce: 'hodinky', nazev: 'Seiko 5 automatic 7009 nefunkční', format: 'KUP_TED',
    stav_kod: 'NEFUNKCNI', strojek: 'AUTOMAT', mena: 'CZK', cena: 900, cena_czk: 900, druh: 'HODINKY',
    model_znacka: 'seiko', model_rada: '5', model_kalibr: '7009', odhad_prodej_nizky: 3200, odhad_prodej_stred: 3600, odhad_prodej_vysoky: 4000,
    zisk_nizky: 1100, verdikt: 'VYHODNE', jistota: 60, ...o,
  } as never,
});
const req = (body: unknown) => new Request('http://localhost/api/radar/koupeno', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('Koupil jsem', () => {
  beforeEach(async () => { await prisma.radarNabidka.deleteMany(); });

  it('založí Flip zakázku s nákupní cenou, událostí a vazbou; podruhé vrátí tutéž', async () => {
    const l = await listing();
    const before = await prisma.zakazka.count();
    const r = await radarBought(l.id, 1150);
    expect(r.nova).toBe(true);
    const z = (await prisma.zakazka.findUnique({ where: { id: r.zakazkaId }, include: { zakaznik: true, udalosti: true } }))!;
    expect(z).toMatchObject({ typ_zakazky: 'Flip', stav: 'Přijato', znacka: 'Seiko', model: '5', kalibr: '7009', nakupni_cena: 1150, trackingToken: null });
    expect(z.zakaznik.jmeno).toBe('Interní Flip');
    expect(z.udalosti[0].typ).toBe('RADAR_NAKUP');
    expect(JSON.parse(z.udalosti[0].payload!)).toMatchObject({ nabidka: l.id, url: l.url, odhad: { prodejStred: 3600 } });
    expect((await prisma.radarNabidka.findUnique({ where: { id: l.id } }))!.zakazka_id).toBe(z.id);

    expect(await radarBought(l.id, 999)).toEqual({ zakazkaId: z.id, nova: false });
    expect(await prisma.zakazka.count()).toBe(before + 1);
    // Souběžné kliknutí taky jen jednou.
    const l2 = await listing();
    const both = await Promise.all([radarBought(l2.id, 500), radarBought(l2.id, 500)]);
    expect(both[0].zakazkaId).toBe(both[1].zakazkaId);
    expect(await prisma.zakazka.count()).toBe(before + 2);
  });

  it('jen z kandidáta (nefunkční / stav neuveden); API kontroluje vstup', async () => {
    const working = await listing({ stav_kod: 'POUZITE' });
    await expect(radarBought(working.id, 500)).rejects.toBeInstanceOf(RadarBuyError);
    expect((await radarBought((await listing({ stav_kod: 'NEZNAMY' })).id, 500)).nova).toBe(true);
    expect((await koupenoPOST(req({ id: 'x', cenaCzk: 500 }))).status).toBe(400);
    expect((await koupenoPOST(req({ id: 1, cenaCzk: -5 }))).status).toBe(400);
    expect((await koupenoPOST(req({ id: 2 ** 31 - 1, cenaCzk: 500 }))).status).toBe(404);
    const l = await listing();
    const res = await koupenoPOST(req({ id: l.id, cenaCzk: 1234.4 }));
    expect(res.status).toBe(201);
    const { zakazkaId } = await res.json();
    expect((await prisma.zakazka.findUnique({ where: { id: zakazkaId } }))!.nakupni_cena).toBe(1234);
  });

  it('bez rozpoznané řady zůstane v zakázce název inzerátu', () => {
    expect(orderFields({ model_znacka: 'prim', model_rada: null, model_kalibr: '66', znacka_zdroj: null, nazev: 'Hodinky PRIM 17 jewels' }))
      .toEqual({ znacka: 'Prim', model: 'Hodinky PRIM 17 jewels', kalibr: '66' });
    expect(orderFields({ model_znacka: null, model_rada: null, model_kalibr: null, znacka_zdroj: 'Zenith', nazev: 'x' }).znacka).toBe('Zenith');
  });

  it('detail zakázky ukáže inzerát; po prodeji radar porovná odhad se skutečností', async () => {
    const l = await listing();
    const { zakazkaId } = await radarBought(l.id, 900);
    const detail = await (await orderGET(new Request('http://localhost'), { params: Promise.resolve({ id: String(zakazkaId) }) })).json();
    expect(detail.radar).toMatchObject({ id: l.id, url: l.url, odhad_prodej_stred: 3600 });

    expect(await radarPurchaseAccuracy()).toMatchObject({ koupeno: 1, prodano: 0, medianChybaPct: null });
    await prisma.zakazka.update({ where: { id: zakazkaId }, data: { stav: 'Prodano', prodano_za: 4000, prodano_kdy: NOW } });
    expect(await radarPurchaseAccuracy()).toEqual({ koupeno: 1, prodano: 1, medianChybaPct: 10 });
    // EUR bez kurzu ČNB se nepočítá (nic se nedopočítává).
    await prisma.zakazka.update({ where: { id: zakazkaId }, data: { prodano_mena: 'EUR', prodano_kurz: null, prodano_za: 160 } });
    expect((await radarPurchaseAccuracy()).prodano).toBe(0);
  });
});

describe('ranní brief (Profit AI)', () => {
  beforeEach(async () => { await prisma.radarNabidka.deleteMany(); });

  it('výhodné kusy jako jedna položka „Radar"; koupené a nevýhodné ne', async () => {
    await listing({ zisk_nizky: 1500, model_rada: 'sport', model_znacka: 'prim', model_kalibr: '66' });
    await listing({ format: 'AUKCE', zisk_nizky: null, max_prihoz: 700, konec: new Date(Date.now() + 3 * 3600_000) });
    await listing({ verdikt: 'NA_HRANE' });
    // Kus bez uvedeného stavu je kandidát taky (CANDIDATE_STAV); funkční kus s verdiktem z dřívějška ne.
    await listing({ stav_kod: 'NEZNAMY', zisk_nizky: 1200 });
    await listing({ stav_kod: 'POUZITE', zisk_nizky: 9000 });
    const bought = await listing({ zisk_nizky: 5000 });
    await radarBought(bought.id, 900);

    const item = (await buildBrief()).items.find(i => i.group === 'Radar')!;
    expect(item.title).toBe('Radar: 3 výhodné kusy k nákupu a opravě');
    expect(item.detail).toContain('Prim Sport');
    expect(item.detail).toContain('1 aukce končí do 24 h');
    expect(item.href).toBe('/radar');
    expect(item.key.length).toBeLessThanOrEqual(80);

    await prisma.radarNabidka.updateMany({ where: { verdikt: 'VYHODNE' }, data: { verdikt: 'NEVYHODNE' } });
    expect((await buildBrief()).items.some(i => i.group === 'Radar')).toBe(false);
  });
});
