/**
 * Watch Radar — rozpoznání modelu a ocenění. Názvy jsou skutečné titulky z Aukra / eBay (běh 2026-12-01),
 * včetně těch, na kterých první verze chybovala (kód pouzdra jako kalibr, quartz Seiko, německé konvoluty).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '@/lib/prisma';
import { brandOf, druhOf, missingFromDescription, modelKey, modelLabel, recognize } from '@/lib/radar/model';
import {
  estimateBuy, estimateSell, landed, learnAskRatio, maxItemPrice, MIN_JISTOTA_VYHODNE, priceStats, valuate, weightedQuantile,
  type Assume, type Candidate, type Comp,
} from '@/lib/radar/valuation';

const NOW = new Date('2026-12-01T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86400_000);

// ── Rozpoznání modelu ─────────────────────────────────────────────────

describe('model z názvu', () => {
  it('Prim: řada a kalibr, přezdívky i s diakritikou', () => {
    expect(modelKey(recognize('Hodinky PRIM SPORT - nefunkční'))).toBe('prim|sport|-');
    expect(modelKey(recognize('Prim Sport 2 kal. 66'))).toBe('prim|sport|66');
    expect(modelKey(recognize('Náramkové hodinky Prim Šupina, kalibr 50'))).toBe('prim|supina|50');
    expect(modelKey(recognize('PRIM televize 68.3 nejde'))).toBe('prim|televize|68');
  });

  it('„ala Rolex" není Rolex', () => {
    expect(brandOf('Prim ala Rolex Oyster')).toBe('prim');
    expect(recognize('Hodinky styl Rolex, nefunkční').znacka).toBeNull();
  });

  it('Seiko: kalibr z reference, kód pouzdra se za kalibr nebere', () => {
    expect(modelKey(recognize('Seiko 5 Automatic 7009-876A'))).toBe('seiko|5|7009');
    expect(modelKey(recognize('NOT WORKING REPAIR FOR PARTS SEIKO 5 AUTOMATIC JAPAN 6309-5260'))).toBe('seiko|5|6309');
    expect(recognize('Seiko Automatic 21 Jewel Uhr 2706-7000 schwarzes Zifferblatt').kalibr).toBe('2706');
    expect(recognize('Seiko 7009 2500 Kč').kalibr).toBe('7009');
  });

  it('Seiko quartz: kalibry 7N/6A/75…, písmenné kalibry s pouzdrem, řada SQ, „Quarzuhr" v názvu', () => {
    for (const t of [
      'Seiko 7N43-8B20 Rare Vintage Mens Watch',
      'Seiko 6A32-00J0 Perpetual Calendar',
      'Vintage 1980 Seiko SQ 7559-5010 Day/Date',
      'Vintage Seiko H601-5009 goldfarben Ana-Digi Alarm',
      'Seiko Alba Carib V33F-6B20 Sun Moon',
      'Seiko M159-5059',
      'Seiko "Railroad Approved" Quarzuhr 70er Jahre',
    ]) expect(recognize(t).quartz, t).toBe(true);
    expect(recognize('Seiko 5 Automatic 7009-876A').quartz).toBe(false);
  });

  it('popis jen doplní chybějící údaj; quartz z popisu nepřebije kalibr z názvu', () => {
    expect(recognize('Seiko automat nefunkční', 'Strojek 7S26, nejde.').kalibr).toBe('7s26');
    expect(recognize('Seiko 7009 nefunkční', 'Mám i Seiko SQ na baterky.').quartz).toBe(false);
  });

  it('jistota roste s řadou a kalibrem; konvolut ji sníží', () => {
    expect(recognize('Prim').jistota).toBe(0.4);
    expect(recognize('Prim Sport kal. 66').jistota).toBe(1);
    expect(recognize('Konvolut 5 ks Prim Sport').jistota).toBeLessThan(0.5);
  });

  it('popisek modelu pro UI', () => {
    expect(modelLabel({ znacka: 'prim', rada: 'sport', kalibr: '66' })).toBe('Prim Sport (kal. 66)');
    expect(modelLabel({ znacka: 'seiko', rada: 'king seiko', kalibr: '5626' })).toBe('King Seiko · 5626');
    expect(modelLabel({ znacka: null, rada: null, kalibr: null })).toBe('Neznámá značka');
  });
});

describe('chybějící díl v popisu', () => {
  it('jasná věta = jistý nález (skutečné popisy z Aukra)', () => {
    expect(missingFromDescription('Hodinky po dědovi. Nefunkční, chybí zadní víčko. Posílám Zásilkovnou.'))
      .toEqual({ veta: 'Nefunkční, chybí zadní víčko', jiste: true });
    expect(missingFromDescription('Hodinky jsou nekompletní torzo – chybí ručičky, sklíčko')?.jiste).toBe(true);
    expect(missingFromDescription('Uhr läuft nicht. Krone fehlt.')?.jiste).toBe(true);
  });

  it('výčet klíčových slov = jen slabý nález, ukáže se jen položka s dílem', () => {
    const tags = 'Stav: viz fota, PRIM, hodinky PRIM, patina, nerezové dýnko, poškrábané sklíčko, na opravu, na díly, k renovaci, pro hodináře, bez korunky, chybí korunka, netestováno, retro hodinky';
    expect(missingFromDescription(tags)).toEqual({ veta: 'bez korunky, chybí korunka', jiste: false });
  });

  it('bez zmínky, zápor nebo rozměr „bez korunky" = nic', () => {
    expect(missingFromDescription(null)).toBeNull();
    expect(missingFromDescription('Hodinky nejdou, nic nechybí, korunka nechybí. Sklo bez škrábanců.')).toBeNull();
    expect(missingFromDescription('Průměr 35 mm bez korunky, nefunkční.')).toBeNull();
    // Skutečný popis: nekompletní je pásek, ne hodinky.
    expect(missingFromDescription('Rozbitý pásek nekompletní moc z něj nezbylo. Krupnute sklíčko v rohu.')).toBeNull();
    expect(missingFromDescription('Nekompletní řemínek, hodinky celé.')).toBeNull();
  });
});

describe('druh kusu', () => {
  it('konvoluty (i německé množné číslo), díly, dámské, nekompletní', () => {
    expect(druhOf('3 Vintage goldfarbene Damenuhren Seiko 1400 8019, Hamilton 8396')).toBe('KONVOLUT');
    expect(druhOf('Seiko & Lotus Uhren NUR TEILE')).toBe('KONVOLUT');
    // Číselníky nástěnných hodin Prim TV a nástěnné hodiny / budíky nejsou náramkové hodinky (nález 2026-12-02).
    expect(druhOf('číselník Prim TV ø 300 , č. P71 !!!')).toBe('DIL');
    expect(druhOf('Nástěnné hodiny Prim')).toBe('DIL');
    expect(druhOf('Budík Prim')).toBe('DIL');
    expect(druhOf('Poljot budík náramkové hodinky 2612')).toBe('HODINKY');
    expect(druhOf('Wecker Armbanduhr Junghans')).toBe('HODINKY');
    expect(druhOf('Prim Sport hodinky ciferník modrý')).toBe('HODINKY');
    expect(druhOf('Konvolut hodinek Prim')).toBe('KONVOLUT');
    expect(druhOf('Seiko Edelstahl Uhrenarmband/Band (Endstücke fehlen) für Teile')).toBe('DIL');
    expect(druhOf('Strojek Prim kal. 66')).toBe('DIL');
    expect(druhOf('Rare Vintage Woman Seiko Silver Watch Japan')).toBe('DAMSKE');
    expect(druhOf('ETERNA KAPESNÍ HODINKY')).toBe('KAPESNI');
    expect(druhOf('STŘÍBRNÉ KLÍČKOVKY')).toBe('KAPESNI');
    expect(druhOf('Antique Pocket Watch Omega')).toBe('KAPESNI');
    expect(druhOf('OHNE GEHÄUSEBODEN FUNKTIONIERT NICHT FÜR TEILE SEIKO ACTUS')).toBe('NEKOMPLETNI');
    expect(druhOf('Nabízím starožitné náramkové hodinky Lenco. Chybí ručičky')).toBe('NEKOMPLETNI');
    expect(druhOf('Seiko Le Grand Sport 6G28 Watch Parts Repair No Crown')).toBe('NEKOMPLETNI');
  });

  it('celé hodinky zůstanou hodinkami (i s chybějícím řemínkem nebo rozměrem „bez korunky")', () => {
    expect(druhOf('SEIKO VINTAGE 11-3500 HANDAUFZUG BLAUES ZIFFERBLATT UHR NEED BAND')).toBe('HODINKY');
    expect(druhOf('Sovětské hodinky START 28 mm (měřeno bez korunky)')).toBe('HODINKY');
    expect(druhOf('Hodinky Prim bez řemínku, nefunkční')).toBe('HODINKY');
    expect(druhOf('Vintage Seiko Sportsmatic Automatic Watch Head For Parts')).toBe('HODINKY');
  });
});

// ── Statistika a ceny ──────────────────────────────────────────────────

describe('statistika', () => {
  it('vážený kvantil: stejné váhy = obyčejný medián; váha táhne k sobě', () => {
    const eq = [1, 2, 3, 4, 5].map(v => ({ v, w: 1 }));
    expect(weightedQuantile(eq, 0.5)).toBe(3);
    expect(weightedQuantile(eq, 0)).toBe(1);
    expect(weightedQuantile(eq, 1)).toBe(5);
    expect(weightedQuantile([{ v: 1, w: 1 }, { v: 10, w: 9 }], 0.5)).toBeGreaterThan(5);
    expect(weightedQuantile([], 0.5)).toBeNaN();
  });

  it('odlehlá cena se od 5 kusů vyřadí; starší prodeje váží méně', () => {
    const c = (cena: number, d = 0): Comp => ({ znacka: 'prim', rada: null, kalibr: null, strojek: 'RUCNI', cena, kdy: daysAgo(d), zdroj: 'AUKRO' });
    const st = priceStats([c(1500), c(1600), c(1700), c(1550), c(1650), c(25000)], NOW)!;
    expect(st.n).toBe(5);
    expect(st.p75).toBeLessThan(2000);
    const old = priceStats([c(1000, 0), c(3000, 720)], NOW)!;
    expect(old.p50).toBeLessThan(1500); // 2 roky staré = 1/16 váhy
  });
});

const A: Assume = { servis: 800, poplatkyPct: 12, cilZisk: 1000, rezervaPct: 10, limitCzk: 3000 };
const cand = (o: Partial<Candidate> = {}): Candidate => ({
  znacka: 'prim', rada: 'sport', kalibr: '66', strojek: 'RUCNI', druh: 'HODINKY', jistotaModelu: 1,
  zdroj: 'AUKRO', format: 'KUP_TED', cenaCzk: 300, cenaKupTedCzk: 300, postovneCzk: 89, dovozDph: false,
  poplatekKupujici: null, kurz: null, maPopis: true, ...o,
});
const comp = (cena: number, o: Partial<Comp> = {}): Comp => ({ znacka: 'prim', rada: 'sport', kalibr: '66', strojek: 'RUCNI', cena, kdy: daysAgo(10), zdroj: 'AUKRO', ...o });

describe('nákup až k vám', () => {
  it('Aukro: zboží + poštovné + poplatek kupujícího; maxItemPrice je přesná inverze', () => {
    const k = cand();
    expect(landed(k, 300)).toBe(300 + 89 + 20);
    for (const budget of [500, 1500, 3000, 20000]) {
      const p = maxItemPrice(k, budget);
      expect(landed(k, p)).toBeLessThanOrEqual(budget);
      expect(landed(k, p + 1)).toBeGreaterThan(budget - 2);
    }
    expect(maxItemPrice(k, 50)).toBe(0);
  });

  it('eBay mimo EU: (zboží + poštovné) × 1,21', () => {
    const k = cand({ zdroj: 'EBAY', postovneCzk: 500, dovozDph: true });
    expect(landed(k, 1000)).toBeCloseTo(1815);
    expect(landed(k, maxItemPrice(k, 3000))).toBeLessThanOrEqual(3000);
  });
});

describe('odhad prodejní ceny', () => {
  it('nejpřesnější úroveň s dostatkem dat; vlastní prodej váží 3×', () => {
    const sold = [comp(1600, { zdroj: 'VLASTNI' }), comp(1500), comp(2500, { rada: null, kalibr: null })];
    const r = estimateSell(cand(), sold, [], NOW, null)!;
    expect(r.uroven).toBe(1);
    expect(r.pocet).toBe(2);
    expect(r.zdroj).toContain('vaše prodeje (1)');
  });

  it('bez prodejů → nabídky Kup teď; s naučeným poměrem přepočtené', () => {
    const asks = [2000, 2200, 2400, 2600].map(c => comp(c, { zdroj: 'NABIDKA' }));
    const raw = estimateSell(cand(), [], asks, NOW, null)!;
    const adj = estimateSell(cand(), [], asks, NOW, 0.7)!;
    expect(raw.zdroj).toContain('neprodané ceny');
    expect(Math.abs(adj.stred - raw.stred * 0.7)).toBeLessThanOrEqual(1);
    expect(adj.stred).toBeLessThan(raw.stred);
  });

  it('poměr prodáno/nabízeno se učí až z 6 + 6 kusů a je omezený', () => {
    const sold = Array.from({ length: 6 }, (_, i) => comp(1000 + i * 10));
    const asks = Array.from({ length: 6 }, (_, i) => comp(2000 + i * 10, { zdroj: 'NABIDKA' }));
    expect(learnAskRatio(sold, asks, 'prim', NOW)).toBeCloseTo(0.5, 1);
    expect(learnAskRatio(sold.slice(0, 5), asks, 'prim', NOW)).toBeNull();
    expect(learnAskRatio(sold.map(c => ({ ...c, cena: c.cena * 10 })), asks, 'prim', NOW)).toBe(1.2);
  });

  it('prestižní řada (King Seiko) neovlivní odhad „jen značka" u běžného Seika', () => {
    const k = cand({ znacka: 'seiko', rada: null, kalibr: null, strojek: 'NEZNAMY' });
    const sold = [comp(6000, { znacka: 'seiko', rada: 'king seiko', kalibr: '5626', zdroj: 'VLASTNI' }), comp(3800, { znacka: 'seiko', rada: '5', kalibr: '7009', zdroj: 'VLASTNI' })];
    expect(estimateSell(k, sold, [], NOW, null)).toBeNull(); // zbyde jen jeden srovnatelný prodej
  });

  it('konečná cena aukce: úroveň „jen značka" až od 5 kusů', () => {
    const k = cand({ rada: null, kalibr: null, strojek: 'NEZNAMY' });
    const buys = (n: number) => Array.from({ length: n }, (_, i) => comp(200 + i * 20, { rada: null, kalibr: null }));
    expect(estimateBuy(k, buys(4), NOW)).toBeNull();
    expect(estimateBuy(k, buys(5), NOW)!.uroven).toBe(5);
  });
});

describe('verdikt', () => {
  const sold = [comp(4000, { zdroj: 'VLASTNI' }), comp(4200), comp(3900), comp(4100), comp(4300), comp(4000), comp(3950), comp(4150)];
  const data = (o: Partial<{ sold: Comp[]; asks: Comp[]; buys: Comp[]; askRatio: number | null }> = {}) => ({ sold, asks: [], buys: [], askRatio: null, ...o });

  it('levný Kup teď s dobrými daty → VYHODNE; zisk = prodej − servis − rezerva − poplatky − nákup', () => {
    const v = valuate(cand(), data(), A, NOW);
    expect(v.verdikt).toBe('VYHODNE');
    expect(v.jistota).toBeGreaterThanOrEqual(MIN_JISTOTA_VYHODNE);
    const low = v.prodej!.nizky;
    expect(v.ziskNizky).toBe(Math.round(low - (800 + low * 0.22) - (300 + 89 + 20)));
    expect(v.maxPrihoz).toBeNull();
  });

  it('drahý kus → NEVYHODNE / NA_HRANE; nad rozpočtem → NAD_LIMIT', () => {
    expect(valuate(cand({ cenaKupTedCzk: 2500, cenaCzk: 2500 }), data(), A, NOW).verdikt).toBe('NEVYHODNE');
    // 2 900 + poštovné + poplatek kupujícího je přes 3 000 → nad rozpočtem, i když cena zboží pod ním je.
    expect(valuate(cand({ cenaKupTedCzk: 2900, cenaCzk: 2900 }), data(), A, NOW).verdikt).toBe('NAD_LIMIT');
    expect(valuate(cand({ cenaKupTedCzk: 1500, cenaCzk: 1500 }), data(), A, NOW).verdikt).toBe('NA_HRANE');
    expect(valuate(cand({ cenaKupTedCzk: 3100, cenaCzk: 3100 }), data(), A, NOW).verdikt).toBe('NAD_LIMIT');
  });

  it('aukce: konečná cena z prodaných nefunkčních kusů; max. příhoz nechá cílový zisk', () => {
    const buys = [comp(600), comp(650), comp(700)];
    const v = valuate(cand({ format: 'AUKCE', cenaCzk: 50, cenaKupTedCzk: null }), data({ buys }), A, NOW);
    expect(v.konecnaZnama).toBe(true);
    expect(v.konecna).toBe(650);
    const k = cand();
    expect(v.prodej!.nizky - v.naklady - landed(k, v.maxPrihoz!)).toBeGreaterThanOrEqual(A.cilZisk - 1);
    expect(v.ziskNizky).not.toBeNull();
  });

  it('aukce bez odhadu konečné ceny: žádný zisk z dnešního příhozu, jen max. příhoz', () => {
    const v = valuate(cand({ format: 'AUKCE', cenaCzk: 1, cenaKupTedCzk: null }), data(), A, NOW);
    expect(v.konecnaZnama).toBe(false);
    expect(v.ziskNizky).toBeNull();
    expect(v.maxPrihoz).toBeGreaterThan(1);
    expect(v.duvod).toContain('přihazuj nejvýš do');
  });

  it('hrubý odhad (jen značka, nabídky) se jako VYHODNE neukáže', () => {
    const asks = [5000, 5200, 5400, 5600].map(c => comp(c, { zdroj: 'NABIDKA', rada: null, kalibr: null }));
    const v = valuate(cand({ rada: null, kalibr: null, jistotaModelu: 0.4, cenaKupTedCzk: 100, cenaCzk: 100 }), data({ sold: [], asks }), A, NOW);
    expect(v.verdikt).toBe('NA_HRANE');
    expect(v.duvod).toContain('hrubý');
  });

  it('popis: jistý chybějící díl → MIMO s citací; výčet slov → nanejvýš NA_HRANE a nižší jistota', () => {
    const sure = valuate(cand({ chybiPopis: { veta: 'chybí zadní víčko', jiste: true } }), data(), A, NOW);
    expect(sure.verdikt).toBe('MIMO');
    expect(sure.duvod).toContain('chybí zadní víčko');
    const clean = valuate(cand(), data(), A, NOW);
    const weak = valuate(cand({ chybiPopis: { veta: 'bez korunky', jiste: false } }), data(), A, NOW);
    expect(clean.verdikt).toBe('VYHODNE');
    expect(weak.verdikt).toBe('NA_HRANE');
    expect(weak.jistota).toBeLessThan(clean.jistota);
    expect(weak.duvod).toContain('ověř na fotkách');
  });

  it('konvolut, díl, dámské, nekompletní → MIMO; bez značky / bez dat → MALO_DAT', () => {
    for (const druh of ['KONVOLUT', 'DIL', 'DAMSKE', 'DETSKE', 'KAPESNI', 'NEKOMPLETNI'] as const) expect(valuate(cand({ druh }), data(), A, NOW).verdikt).toBe('MIMO');
    expect(valuate(cand({ znacka: null }), data(), A, NOW).verdikt).toBe('MALO_DAT');
    expect(valuate(cand({ znacka: 'doxa' }), data(), A, NOW).verdikt).toBe('MALO_DAT');
  });
});

// ── Běh nad DB ─────────────────────────────────────────────────────────

describe('ocenění v DB', () => {
  let n = 0;
  const row = (o: Record<string, unknown>) => prisma.radarNabidka.create({
    data: {
      zdroj: 'AUKRO', externi_id: `t${++n}`, url: 'https://aukro.cz/x', sekce: 'starozitne', format: 'KUP_TED', stav_kod: 'NEFUNKCNI',
      strojek: 'RUCNI', mena: 'CZK', cena: 300, cena_czk: 300, postovne: 89, ...o,
    } as never,
  });

  beforeEach(async () => { await prisma.radarNabidka.deleteMany(); });

  it('rozpozná modely, smaže quartz, ocení kandidáty z prodejů a uloží odhad', async () => {
    const { radarValuate } = await import('@/lib/radar/valuate');
    for (const [i, c] of [3900, 4000, 4100, 4200, 4300].entries()) {
      await row({ nazev: `Hodinky Prim Sport kal. 66 funkční ${i}`, prodejce: `p${i}`, stav: 'PRODANO', stav_kod: 'POUZITE', konecna_cena_czk: c, uzavreno_kdy: daysAgo(5) });
    }
    // Znovu vystavený stejný kus (stejný prodejce + název) se počítá jednou.
    await row({ nazev: 'Hodinky Prim Sport kal. 66 funkční 0', prodejce: 'p0', stav: 'PRODANO', stav_kod: 'POUZITE', konecna_cena_czk: 9000, uzavreno_kdy: daysAgo(30) });
    const k = await row({ nazev: 'Prim Sport kal. 66 nefunkční', cena: 300, cena_czk: 300, cena_kup_ted: 300, detail_kdy: NOW });
    const q = await row({ nazev: 'Seiko 7N43-8B20 nefunkční', strojek: 'NEZNAMY' });
    const lot = await row({ nazev: 'Konvolut 5 ks hodinek Prim nefunkční' });

    const r = await radarValuate(3000, NOW);
    expect(r.quartz).toBe(1);
    expect(await prisma.radarNabidka.findUnique({ where: { id: q.id } })).toBeNull();

    const v = (await prisma.radarNabidka.findUnique({ where: { id: k.id } }))!;
    expect(v.model_klic).toBe('prim|sport|66');
    expect(v.odhad_pocet).toBe(5);
    expect(v.odhad_prodej_vysoky!).toBeLessThan(5000);
    expect(v.verdikt).toBe('VYHODNE');
    expect(v.oceneno_kdy?.getTime()).toBe(NOW.getTime());
    expect((await prisma.radarNabidka.findUnique({ where: { id: lot.id } }))!.verdikt).toBe('MIMO');
  });

  it('přesnost: medián odchylky odhadu konečné ceny od skutečnosti', async () => {
    const { radarAccuracy } = await import('@/lib/radar/valuate');
    expect((await radarAccuracy()).medianChybaPct).toBeNull();
    await row({ nazev: 'a', stav: 'PRODANO', konecna_cena_czk: 500, odhad_konecna_czk: 400, odhad_konecna_znama: true });
    await row({ nazev: 'b', stav: 'PRODANO', konecna_cena_czk: 500, odhad_konecna_czk: 550, odhad_konecna_znama: true });
    await row({ nazev: 'c', stav: 'PRODANO', konecna_cena_czk: 500, odhad_konecna_czk: 50, odhad_konecna_znama: false });
    expect(await radarAccuracy()).toEqual({ aukce: 2, medianChybaPct: 15 });
  });
});
