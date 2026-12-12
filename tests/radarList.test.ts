/**
 * Watch Radar — výpis pro záložku Radar a nastavení přes API (jen DB, síť se nevolá).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '@/lib/prisma';
import { parseQuery, radarList, type RadarQuery } from '@/lib/radar/list';

vi.mock('@/lib/radar/aukroClient', async orig => ({
  ...(await orig<typeof import('@/lib/radar/aukroClient')>()),
  aukroSearchPage: vi.fn(async () => { throw new Error('síť v testu'); }),
  aukroDetail: vi.fn(async () => { throw new Error('síť v testu'); }),
}));
vi.mock('@/lib/ebay', async orig => ({ ...(await orig<typeof import('@/lib/ebay')>()), browseSearch: vi.fn(async () => { throw new Error('síť v testu'); }) }));

const Q = (o: Partial<RadarQuery> = {}): RadarQuery => ({ ...parseQuery(new URLSearchParams()), ...o });
let n = 0;
const row = (o: Record<string, unknown>) => prisma.radarNabidka.create({
  data: {
    zdroj: 'AUKRO', externi_id: `l${++n}`, url: 'https://aukro.cz/x', sekce: 'starozitne', nazev: 'Prim Sport', format: 'KUP_TED',
    stav_kod: 'NEFUNKCNI', strojek: 'RUCNI', mena: 'CZK', cena: 300, cena_czk: 300, cena_kup_ted: 300, postovne: 89,
    model_znacka: 'prim', model_rada: 'sport', druh: 'HODINKY', ...o,
  } as never,
});

describe('parametry výpisu', () => {
  it('jen povolené hodnoty, jinak výchozí', () => {
    const q = parseQuery(new URLSearchParams({ view: 'x', verdikt: 'DROP TABLE', zdroj: 'AMAZON', sort: 'id', page: '-1', znacka: "seiko'; --", q: 'a'.repeat(200) }));
    expect(q).toMatchObject({ view: 'kandidati', verdikt: 'doporucene', zdroj: null, sort: 'zisk', page: 0, znacka: null });
    expect(q.q).toHaveLength(80);
    expect(parseQuery(new URLSearchParams({ view: 'prodane', zdroj: 'EBAY', format: 'AUKCE', znacka: 'Seiko', page: '2' })))
      .toMatchObject({ view: 'prodane', zdroj: 'EBAY', format: 'AUKCE', znacka: 'seiko', page: 2 });
  });
});

describe('výpis', () => {
  beforeEach(async () => { await prisma.radarNabidka.deleteMany(); });

  it('doporučené = výhodné + na hraně, výhodné první, pak podle obvyklého zisku; počty verdiktů pro záložky', async () => {
    await row({ nazev: 'A', verdikt: 'VYHODNE', zisk_nizky: 1500, zisk_stredni: 2000 });
    await row({ nazev: 'B', verdikt: 'NA_HRANE', zisk_nizky: 300, zisk_stredni: 5000 }); // vyšší zisk, ale jen na hraně → až za výhodnými
    await row({ nazev: 'C', verdikt: 'VYHODNE', zisk_nizky: 2500, zisk_stredni: 3000 });
    await row({ nazev: 'D', verdikt: 'NEVYHODNE', zisk_nizky: -400 });
    await row({ nazev: 'E', verdikt: 'VYHODNE', stav: 'PRODANO', konecna_cena_czk: 500 }); // už neběží
    await row({ nazev: 'F', verdikt: 'NA_HRANE', stav_kod: 'NEZNAMY', zisk_nizky: 200, zisk_stredni: 400 }); // stav neuveden = kandidát
    await row({ nazev: 'G', verdikt: 'VYHODNE', stav_kod: 'POUZITE', zisk_nizky: 9000 }); // funkční kus kandidát není
    const r = await radarList(Q());
    expect(r.items.map(i => i.nazev)).toEqual(['C', 'A', 'B', 'F']);
    expect(r.verdikty).toEqual({ VYHODNE: 2, NA_HRANE: 2, NEVYHODNE: 1 });
    expect((await radarList(Q({ verdikt: 'vse' }))).total).toBe(5);
  });

  it('filtry zdroj / formát / značka / text; aukce s Kup teď patří do obou formátů', async () => {
    await row({ nazev: 'Prim aukce', format: 'AUKCE', verdikt: 'VYHODNE' });
    await row({ nazev: 'Prim obojí', format: 'AUKCE_KUP_TED', verdikt: 'VYHODNE' });
    await row({ nazev: 'Seiko 7009', zdroj: 'EBAY', model_znacka: 'seiko', verdikt: 'VYHODNE', mena: 'EUR', cena: 40, kurz_czk: 25, cena_kup_ted: 40, cena_czk: 1000, postovne: 10, dovoz_dph: true });
    expect((await radarList(Q({ format: 'AUKCE' }))).total).toBe(2);
    expect((await radarList(Q({ format: 'KUP_TED' }))).total).toBe(2);
    expect((await radarList(Q({ zdroj: 'EBAY' }))).items[0].nazev).toBe('Seiko 7009');
    expect((await radarList(Q({ znacka: 'prim' }))).total).toBe(2);
    expect((await radarList(Q({ q: '7009' }))).total).toBe(1);
  });

  it('rozpad nákupu: Aukro poplatek, eBay poštovné v Kč a DPH; původní cena v EUR', async () => {
    await row({ nazev: 'Aukro', verdikt: 'NA_HRANE', odhad_konecna_czk: 600, odhad_nakup_czk: 724, zisk_nizky: 100 });
    await row({ nazev: 'eBay', zdroj: 'EBAY', verdikt: 'NA_HRANE', zisk_nizky: 50, mena: 'EUR', cena: 40, cena_kup_ted: 40, kurz_czk: 25, cena_czk: 1000, postovne: 10, dovoz_dph: true });
    const { items } = await radarList(Q());
    const a = items.find(i => i.nazev === 'Aukro')!.odhad!.nakup;
    expect(a).toMatchObject({ zbozi: 600, postovne: 89, poplatek: 35, dph: 0, celkem: 724 });
    const e = items.find(i => i.nazev === 'eBay')!;
    expect(e.odhad!.nakup).toMatchObject({ zbozi: 1000, postovne: 250, poplatek: 0, dph: 263 });
    expect(e.cena_puvodni).toBe(40);
  });

  it('prodané: funkční / nefunkční, nejnovější nahoře', async () => {
    await row({ nazev: 'funkční starší', stav: 'PRODANO', stav_kod: 'POUZITE', konecna_cena_czk: 1500, uzavreno_kdy: new Date('2026-11-01') });
    await row({ nazev: 'funkční novější', stav: 'PRODANO', stav_kod: 'POUZITE', konecna_cena_czk: 1700, uzavreno_kdy: new Date('2026-11-20') });
    await row({ nazev: 'nefunkční', stav: 'PRODANO', konecna_cena_czk: 300, uzavreno_kdy: new Date('2026-11-10') });
    await row({ nazev: 'neprodáno', stav: 'NEPRODANO' });
    await row({ nazev: 'bez stavu', stav: 'PRODANO', stav_kod: 'NEZNAMY', konecna_cena_czk: 1200, uzavreno_kdy: new Date('2026-10-01') });
    await row({ nazev: 'kapesní', stav: 'PRODANO', stav_kod: 'POUZITE', konecna_cena_czk: 900, druh: 'KAPESNI' }); // do srovnání nepatří
    // Kusy bez uvedeného stavu radar počítá taky (s nižší vahou) → patří do „prodaných" a mají vlastní filtr.
    expect((await radarList(Q({ view: 'prodane' }))).items.map(i => i.nazev)).toEqual(['funkční novější', 'nefunkční', 'funkční starší', 'bez stavu']);
    expect((await radarList(Q({ view: 'prodane', stav: 'funkcni' }))).total).toBe(2);
    expect((await radarList(Q({ view: 'prodane', stav: 'nefunkcni' }))).total).toBe(1);
    expect((await radarList(Q({ view: 'prodane', stav: 'neuveden' }))).total).toBe(1);
    expect(parseQuery(new URLSearchParams({ stav: 'neuveden' })).stav).toBe('neuveden');
  });

  it('stránkování po 40', async () => {
    for (let i = 0; i < 45; i++) await row({ nazev: `x${i}`, verdikt: 'VYHODNE', zisk_nizky: i });
    const p0 = await radarList(Q()), p1 = await radarList(Q({ page: 1 }));
    expect(p0.items).toHaveLength(40);
    expect(p1.items).toHaveLength(5);
    expect(p0.total).toBe(45);
  });
});

describe('nastavení přes API', () => {
  const post = async (body: unknown) => {
    const { POST } = await import('@/app/api/radar/route');
    return POST(new Request('http://localhost/api/radar', { method: 'POST', body: JSON.stringify(body) }));
  };

  it('uloží limit, rezervu a značky; vrátí stav s novými hodnotami', async () => {
    const r = await post({ action: 'config', limitCzk: 5000, rezervaPct: 15, brands: ['Seiko', ' Prim ', 'Glashütte', 'seiko'] });
    expect(r.status).toBe(200);
    const d = await r.json();
    expect(d.config).toEqual({ limitCzk: 5000, brands: ['seiko', 'prim', 'glashutte'] });
    expect(d.predpoklady.rezervaPct).toBe(15);
    await post({ action: 'config', limitCzk: 3000, rezervaPct: 10, brands: ['seiko', 'prim'] });
  });

  it('nesmysly odmítne a nic neuloží', async () => {
    for (const body of [
      { action: 'config', limitCzk: 50 }, { action: 'config', limitCzk: 3000.5 }, { action: 'config', rezervaPct: 99 },
      { action: 'config', brands: [] }, { action: 'config', brands: ['<script>'] }, { action: 'config', brands: 'seiko' },
      { action: 'config' }, { action: 'smazat' },
    ]) expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    const { radarConfig } = await import('@/lib/radar/collector');
    expect(await radarConfig()).toEqual({ limitCzk: 3000, brands: ['seiko', 'prim'] });
  });
});
