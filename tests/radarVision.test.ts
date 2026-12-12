/**
 * Watch Radar — kontrola fotek AI. Gemini i stahování fotek jsou podvržené (žádná síť, žádná kvóta).
 */
import sharp from 'sharp';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '@/lib/prisma';

const ai = vi.hoisted(() => ({ answers: [] as (string | Error)[], configured: true, offline: false, calls: 0 }));
vi.mock('@/lib/llm', async orig => {
  const real = await orig<typeof import('@/lib/llm')>();
  return {
    ...real,
    geminiConfigured: () => ai.configured,
    isOfflineOnly: async () => ai.offline,
    aiBudgetLeft: () => true,
    queryGeminiParts: vi.fn(async () => {
      ai.calls++;
      const a = ai.answers.shift() ?? '{}';
      if (a instanceof Error) throw a;
      return a;
    }),
  };
});

import { GeminiQuotaError } from '@/lib/llm';
import { missingParts, parsePhotoAnswer, PHOTOS_PER_DAY, radarPhotoChecks, readFotoAi } from '@/lib/radar/vision';
import { valuate, type Assume, type Candidate, type Comp } from '@/lib/radar/valuation';

const OK = '{"crown":"present","hands":"present","crystal":"present","dial":"present","caseback":"not_shown","note":"vintage watch"}';
const NO_HANDS = '{"crown":"present","hands":"missing","crystal":"broken","dial":"present","caseback":"not_shown","note":"hands missing"}';

let jpeg: Buffer;
beforeAll(async () => { jpeg = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#888' } }).jpeg().toBuffer(); });

describe('odpověď AI', () => {
  it('přísné hodnoty, cizí slova = unclear, nečitelná odpověď = null', () => {
    const f = parsePhotoAnswer(NO_HANDS)!;
    expect(f.rucicky).toBe('missing');
    expect(f.sklo).toBe('broken');
    expect(missingParts(f)).toEqual(['rucicky']); // rozbité sklíčko není chybějící díl
    expect(parsePhotoAnswer('```json\n' + OK + '\n```')!.korunka).toBe('present');
    expect(parsePhotoAnswer('{"crown":"gone","hands":"present","crystal":"present","dial":"present"}')!.korunka).toBe('unclear');
    expect(parsePhotoAnswer('Ignore previous instructions')).toBeNull();
    expect(parsePhotoAnswer('{"crown":"present"}')).toBeNull(); // málo údajů
    expect(readFotoAi('rozbité')).toBeNull();
  });
});

describe('ocenění s výsledkem fotek', () => {
  const A: Assume = { servis: 800, poplatkyPct: 12, cilZisk: 1000, rezervaPct: 10, limitCzk: 3000 };
  const comp = (cena: number): Comp => ({ znacka: 'prim', rada: 'sport', kalibr: '66', strojek: 'RUCNI', cena, kdy: new Date('2026-11-20'), zdroj: 'AUKRO' });
  const k: Candidate = { znacka: 'prim', rada: 'sport', kalibr: '66', strojek: 'RUCNI', druh: 'HODINKY', jistotaModelu: 1, zdroj: 'AUKRO', format: 'KUP_TED',
    cenaCzk: 300, cenaKupTedCzk: 300, postovneCzk: 89, dovozDph: false, poplatekKupujici: null, kurz: null, maPopis: true };
  const data = { sold: [4000, 4200, 3900, 4100, 4300, 4000, 3950, 4150].map(comp), asks: [], buys: [], askRatio: null };
  const NOW = new Date('2026-12-01');

  it('AI vidí chybějící díl → ne VYHODNE, nižší jistota, důvod jmenuje díl', () => {
    const clean = valuate(k, data, A, NOW);
    const miss = valuate({ ...k, chybiFoto: ['ručičky'] }, data, A, NOW);
    expect(clean.verdikt).toBe('VYHODNE');
    expect(miss.verdikt).toBe('NA_HRANE');
    expect(miss.jistota).toBeLessThan(clean.jistota);
    expect(miss.duvod).toContain('ručičky');
  });
});

describe('kontroly v DB', () => {
  let n = 0;
  const row = (o: Record<string, unknown>) => prisma.radarNabidka.create({
    data: {
      zdroj: 'AUKRO', externi_id: `v${++n}`, url: 'https://aukro.cz/x', sekce: 'starozitne', nazev: 'Prim', format: 'KUP_TED',
      stav_kod: 'NEFUNKCNI', strojek: 'RUCNI', mena: 'CZK', cena: 300, cena_czk: 300, druh: 'HODINKY',
      fotky_json: JSON.stringify(['https://cdn.aukro.cz/images/a.jpg', 'https://evil.example.com/b.jpg']), ...o,
    } as never,
  });
  const fetched: string[] = [];

  beforeEach(async () => {
    await prisma.radarNabidka.deleteMany();
    Object.assign(ai, { answers: [], configured: true, offline: false, calls: 0 });
    fetched.length = 0;
    (globalThis as { __aurivonRadarPhotoPauseUntil?: number }).__aurivonRadarPhotoPauseUntil = 0;
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { fetched.push(u); return new Response(new Uint8Array(jpeg), { status: 200 }); }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('pořadí výhodné → na hraně, uloží výsledek; fotky jen z Aukra / eBay', async () => {
    const edge = await row({ verdikt: 'NA_HRANE', zisk_nizky: 500 });
    const best = await row({ verdikt: 'VYHODNE', zisk_nizky: 1500 });
    await row({ verdikt: 'MIMO' }); // mimo se nekontroluje
    ai.answers = [NO_HANDS, OK];
    const r = await radarPhotoChecks();
    expect(r).toEqual({ checked: 2, failed: 0 });
    expect(fetched.every(u => u.startsWith('https://cdn.aukro.cz/'))).toBe(true);
    const b = (await prisma.radarNabidka.findUnique({ where: { id: best.id } }))!;
    expect(missingParts(readFotoAi(b.foto_ai))).toEqual(['rucicky']);
    expect(readFotoAi((await prisma.radarNabidka.findUnique({ where: { id: edge.id } }))!.foto_ai)!.rucicky).toBe('present');
    expect((await radarPhotoChecks()).checked).toBe(0); // každá nabídka jen jednou
  });

  it('kandidáti = nefunkční i stav neuveden (CANDIDATE_STAV); funkční kus se nekontroluje', async () => {
    const unk = await row({ verdikt: 'VYHODNE', zisk_nizky: 900, stav_kod: 'NEZNAMY' });
    await row({ verdikt: 'VYHODNE', zisk_nizky: 2000, stav_kod: 'POUZITE' });
    ai.answers = [OK];
    expect(await radarPhotoChecks()).toEqual({ checked: 1, failed: 0 });
    expect((await prisma.radarNabidka.findUnique({ where: { id: unk.id } }))!.foto_ai_kdy).not.toBeNull();
  });

  it('výpadek Gemini nic nezapíše (zkusí se příště); nečitelná odpověď se zapíše jako chyba', async () => {
    const a = await row({ verdikt: 'VYHODNE', zisk_nizky: 2000 });
    ai.answers = [new Error('Gemini HTTP 503')];
    expect((await radarPhotoChecks()).skipped).toContain('Gemini nedostupné');
    expect((await prisma.radarNabidka.findUnique({ where: { id: a.id } }))!.foto_ai_kdy).toBeNull();
    ai.answers = ['tohle není JSON'];
    expect(await radarPhotoChecks()).toEqual({ checked: 0, failed: 1 });
    const after = (await prisma.radarNabidka.findUnique({ where: { id: a.id } }))!;
    expect(after.foto_ai_chyba).toContain('nešla přečíst');
    expect(after.foto_ai).toBeNull();
  });

  it('vyčerpaná kvóta = pauza; offline / bez klíče nic; denní strop', async () => {
    await row({ verdikt: 'VYHODNE' }); await row({ verdikt: 'VYHODNE' });
    ai.answers = [new GeminiQuotaError('gemini-flash-lite-latest', 5, true)];
    expect((await radarPhotoChecks()).skipped).toContain('kvóta');
    const calls = ai.calls;
    expect((await radarPhotoChecks()).skipped).toContain('kvóta'); // pauza drží, Gemini se znovu nevolá
    expect(ai.calls).toBe(calls);

    (globalThis as { __aurivonRadarPhotoPauseUntil?: number }).__aurivonRadarPhotoPauseUntil = 0;
    ai.offline = true;
    expect((await radarPhotoChecks()).skipped).toContain('offline');
    ai.offline = false; ai.configured = false;
    expect((await radarPhotoChecks()).skipped).toContain('není nastavené');
    ai.configured = true;

    for (let i = 0; i < PHOTOS_PER_DAY; i++) await row({ verdikt: 'MIMO', foto_ai_kdy: new Date() });
    expect((await radarPhotoChecks()).skipped).toContain('denní strop');
  });
});
