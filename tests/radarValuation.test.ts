/**
 * Watch Radar — rozpoznání modelu a ocenění. Názvy jsou skutečné titulky z Aukra / eBay (běh 2026-12-01),
 * včetně těch, na kterých první verze chybovala (kód pouzdra jako kalibr, quartz Seiko, německé konvoluty).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '@/lib/prisma';
import { brandOf, druhOf, missingFromDescription, modelKey, modelLabel, recognize } from '@/lib/radar/model';
import {
  CHANCE_PRIOR, compsFromRows, estimateBuy, estimateSell, landed, learnAskRatio, maxItemPrice, MIN_JISTOTA_VYHODNE, MIN_SANCE_NA_HRANE,
  MIN_SANCE_VYHODNE, NEZNAMY_JISTOTA_F, priceStats, sanceFromDuvod, sellStats, valuate, weightedQuantile, winChance,
  type Assume, type Candidate, type Comp, type CompRow, type ValuateData,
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

describe('značky doplněné z dat (2026-12-12)', () => {
  it('nové značky, azbuka a překlepy', () => {
    expect(brandOf('Sovětské hodinky ZARJA 17 kamenů')).toBe('zaria');
    expect(brandOf('Часы Заря СССР')).toBe('zaria');
    expect(brandOf('Ruské hodinky Paběda')).toBe('pobeda');
    expect(brandOf('Часы Победа')).toBe('pobeda');
    expect(brandOf('Кировские')).toBe('kirovskie');
    expect(brandOf('LANCO Antimagnetic 17 Jewels')).toBe('lanco');
    expect(brandOf('Girard Perregaux Gyromatic')).toBe('girard perregaux');
    expect(brandOf('Jaeger-LeCoultre automatic')).toBe('jaeger lecoultre');
    expect(brandOf('IWC Schaffhausen cal. 89')).toBe('iwc');
    expect(brandOf('Hodinky poliot')).toBe('poljot');
    expect(brandOf('Vzácné vintage hodinky START (СССР) 17 kamenej')).toBe('start');
    // Tečka na konci slova nesmí rozbít značku; desetinný kalibr Primu zůstane.
    expect(brandOf('Stříbrné Omega.')).toBe('omega');
    expect(recognize('Prim kal. 66.3 nefunkční').kalibr).toBe('66');
  });

  it('krátká víceznačná slova: „líp" není LIP, LIP jen ve spojení', () => {
    expect(brandOf('Hodinky jdou líp než nové')).toBeNull();
    expect(brandOf('Montre LIP Dauphine')).toBe('lip');
    expect(modelLabel({ znacka: 'girard perregaux', rada: null, kalibr: null })).toBe('Girard-Perregaux');
    expect(modelLabel({ znacka: 'west end', rada: null, kalibr: null })).toBe('West End');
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

  it('příslušenství, nářadí a knihy jsou díl, ne hodinky (skutečné titulky z Aukra 2026-12-12)', () => {
    for (const t of [
      '18mm pryžový řemen světle hnědý !!!', 'BAREX staré hodinkové řemínky 20 mm', 'Řemínky na hodinky', 'vypouklá sklíčka plast ø 396 !!!',
      'nový kovový tah 20mm, č. A6 !!!', 'osičky - stěžejky na NH, rozměr 18mm', 'montážní páky na snímání hodinkových ruček - sada !!!',
      'klešťový stahovák hodinkových ručiček !!!', 'hodinářská kovadlinka - malé kopyto na šperky č. 16!!', '10x hodinářské prstové návleky',
      'STAROŽITNÉ ETUE NA NÁRAMKOVÉ HODINKY (S903)', 'Krabička náramkových hodinek-*12-863',
      'PRIMKY - HOVORKA / HODINKY A BUDÍKY PRIM II. ROZŠÍŘENÉ VYDÁNÍ (3821)', 'Primky – Libor Hovorka, 2. rozšířené vydání, 688 stran, pěkný stav',
      'sklíčka na hodinky Prim TV Televize automatic', 'Krabička originál na hodinky PRIM', 'ORIGINÁLNÍ KRABIČKA OMEGA',
      'STARÝ KATALOG HODINEK / RAYMOND WEIL GENEVE', 'Dobový roztahovací náramek k hodinkám, kov, stav viz foto.',
      'KRABIČKA+ZÁRUČÁK NA NÁRAMKOVÉ HODINKY Z ROKU 1962', 'PRIM - STAVĚCÍ PÁKA NA k. 64-66-68-69-96, DÍLY NA HODINKY PRIM, NOVÉ',
      // Díly prodávané zvlášť (u kusů bez uvedeného stavu se jinak oceňovaly jako celé hodinky).
      'Číselník na hodinky PRIM " LUMINISCENČNÍ PAVOUČEK"', 'ručky Prim, zlacené, nepoužité !!', 'luneta PS2 Prim Sport, var. č. 2 !!!',
      'DEKLÍK - PRIM PS2, automatic.', 'těsnění Prim - originál !!!', 'JUNGHANS - NOVÉ POUZDRO NA ART DECO STAROŽITNÉ NÁRAMKOVÉ HOD',
      'Originál pozlacené pouzdro a číselník náramkových hodinek OMEGA', 'Zadní průhledné dynko(víčko) na Prim Sport II',
    ]) expect(druhOf(t), t).toBe('DIL');
  });

  it('hodinky s příslušenstvím zůstanou hodinkami', () => {
    for (const t of [
      'Hodinky Prim s koženým řemínkem', 'Prim Sport II, funkční s gum. řemínkem, velmi pěkné !', 'PRIM + krabička top. č.3',
      '*** NEW OLD STOCK S KRABIČKOU PRIM REFERENCE: 66 464 3 - 1982 ***', 'PRIM 63 215 3 – vč. záručního listu a krabičky!',
      'Pánské hodinky Seiko 5 Speed Racer modré + řemínek', 'LIMITKA! Wenger Attitude Heritage Limited Edition + 7 řemínků!',
      'Burberry BU9809 Swiss Made chronograf Ronda 5030.D s krabičkou', '1958 PRIM KAL. 50, TYP 010, KRABIČKA, ZÁRUČÁK, TOP',
      'Hodinky Tissot Seastar funkční s rozbitým sklíčkem', 'Seiko 5 automatic 7009, ocelový tah',
      // Díl jako popis vady / vlastnosti celých hodinek.
      'Letecké Lenco, spadlá ručka, nefunkční stav, pánské, průměr=cca 3,2 cm', 'RECTA Grand Prix 76612 – ruční nátah, malá vteřinovka, 36 mm',
      'Orano, průměr=3,1 cm, funkční stav, krakelované sklíčko, náramkové pán', 'Prim Sport hodinky ciferník modrý',
    ]) expect(druhOf(t), t).toBe('HODINKY');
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
  it('sdružený odhad: jemnější úroveň posune odhad ke svému mediánu, obyčejný kus se srovná s kusy bez řady', () => {
    const plain = Array.from({ length: 10 }, () => comp(1000, { rada: null, kalibr: null }));
    const sport = Array.from({ length: 6 }, () => comp(2000));
    const r = estimateSell(cand(), [...plain, ...sport], [], NOW, null)!;
    expect(r.uroven).toBe(1);
    // 6 Sportů za 2 000 proti 10 obyčejným za 1 000: odhad blízko Sportům, ale stažený k značce (váha n/(n + 3) na úroveň).
    expect(r.stred).toBeGreaterThan(1500);
    expect(r.stred).toBeLessThan(2000);
    // Kus bez rozpoznané řady: prodané Sporty ho nezvednou.
    expect(estimateSell(cand({ rada: null, kalibr: null }), [...plain, ...sport], [], NOW, null)!.stred).toBe(1000);
    // Ani samé stejné ceny nedají nulové rozpětí (jeden kus se může prodat levněji).
    expect(r.nizky).toBeLessThan(r.stred * 0.9);
  });

  it('vlastní prodeje posunou celé rozpětí z Aukra s vahou α = vlastní/(vlastní + 2), nepřehlasuje je 100 aukcí', () => {
    const aukro = Array.from({ length: 100 }, (_, i) => comp(1400 + (i % 5) * 100)); // 1 400–1 800, medián 1 600
    const base = sellStats(aukro, NOW)!;
    expect(base.p50).toBeCloseTo(1600, -1);
    const own2 = sellStats([...aukro, comp(2500, { zdroj: 'VLASTNI' }), comp(2500, { zdroj: 'VLASTNI' })], NOW)!;
    expect(own2.alfa).toBeCloseTo(0.5);
    expect(own2.p50).toBeCloseTo(Math.sqrt(1600 * 2500), -1); // geometrický průměr ≈ 2 000
    // Spodní i horní odhad se posune stejným poměrem.
    expect(own2.p25 / base.p25).toBeCloseTo(own2.p50 / base.p50, 5);
    expect(own2.p75 / base.p75).toBeCloseTo(own2.p50 / base.p50, 5);
    // Dřív: 2 vlastní (váha 3) mezi 100 aukcemi skoro nic neznamenaly.
    expect(priceStats([...aukro, comp(2500, { zdroj: 'VLASTNI' }), comp(2500, { zdroj: 'VLASTNI' })], NOW)!.p50).toBeLessThan(1700);
    // estimateSell: vaše prodeje = prémie proti trhu téhož modelu, α = 2/(2 + 2) → stejný geometrický průměr.
    const r = estimateSell(cand(), [...aukro, comp(2500, { zdroj: 'VLASTNI' }), comp(2500, { zdroj: 'VLASTNI' })], [], NOW, null)!;
    expect(Math.abs(r.stred - own2.p50)).toBeLessThan(15);
    expect(r.zdroj).toContain('prodáno na Aukru (100 funkčních) + vaše prodeje (2, váha 50 %)');
    // Prémie se měří proti trhu TÉHOŽ modelu: Televize prodaná za 2 500 Kč (Aukro ~3 700) obyčejný Prim nezvedne, ale sníží.
    const plainK = cand({ rada: null, kalibr: null });
    const market = [...aukro.map(c => ({ ...c, rada: null, kalibr: null })), ...Array.from({ length: 10 }, () => comp(3700, { rada: 'televize', kalibr: '68' }))];
    const tv = comp(2500, { zdroj: 'VLASTNI', rada: 'televize', kalibr: '68' });
    expect(estimateSell(plainK, [...market, tv], [], NOW, null)!.stred).toBeLessThan(estimateSell(plainK, market, [], NOW, null)!.stred);
    // Jen vlastní prodeje → jejich vlastní rozpětí.
    expect(sellStats([comp(2000, { zdroj: 'VLASTNI' }), comp(3000, { zdroj: 'VLASTNI' })], NOW)!.alfa).toBe(1);
    expect(estimateSell(cand(), [comp(2000, { zdroj: 'VLASTNI' }), comp(3000, { zdroj: 'VLASTNI' })], [], NOW, null)!.zdroj).toContain('vaše prodeje (2)');
  });

  it('prodané kusy bez stavu a nefunkční se přepočtou posunem stavu; bez funkčního prodeje se prodej neodhaduje', () => {
    const sold = [comp(1500), comp(1500), comp(3000, { zdroj: 'AUKRO_BEZ_STAVU' }), comp(3000, { zdroj: 'AUKRO_BEZ_STAVU' })];
    const r = estimateSell(cand(), sold, [], NOW, null)!;
    expect(r.zdroj).toContain('2 funkčních + 2 bez stavu / nefunkčních, přepočteno');
    expect(r.stred).toBeGreaterThanOrEqual(1500);
    expect(r.stred).toBeLessThan(3000);
    // Nefunkční kusy (nákupy) se přepočtou na funkční: levné nefunkční prodejní odhad nestáhnou na svou cenu.
    const withBuys = estimateSell(cand(), [comp(1500), comp(1500)], [], NOW, null, { buys: [comp(300), comp(300), comp(300)] })!;
    expect(withBuys.stred).toBeGreaterThan(1000);
    // Bez jediného prodaného funkčního kusu (jen bez stavu) → odhad prodeje není (a nabídky chybí).
    expect(estimateSell(cand(), Array.from({ length: 6 }, () => comp(2000, { zdroj: 'AUKRO_BEZ_STAVU' })), [], NOW, null)).toBeNull();
  });

  it('bez prodejů → nabídky Kup teď; s naučeným poměrem přepočtené', () => {
    const asks = [2000, 2200, 2400, 2600].map(c => comp(c, { zdroj: 'NABIDKA' }));
    const raw = estimateSell(cand(), [], asks, NOW, null)!;
    const adj = estimateSell(cand(), [], asks, NOW, 0.7)!;
    expect(raw.zdroj).toContain('neprodané ceny');
    // bez poměru se bere výchozí 0,6 a jen levnější čtvrtina nabídek → nikdy nad nejnižší nabízenou cenu
    expect(raw.stred).toBeLessThan(2000);
    expect(Math.abs(adj.stred - raw.stred * 0.7 / 0.6)).toBeLessThanOrEqual(1);
    expect(raw.nizky).toBeLessThan(raw.stred);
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

  it('konečná cena aukce: aspoň 5 prodaných kusů značky a aspoň 1 ve stavu kandidáta', () => {
    const k = cand({ rada: null, kalibr: null, strojek: 'NEZNAMY' });
    const buys = (n: number) => Array.from({ length: n }, (_, i) => comp(200 + i * 20, { rada: null, kalibr: null }));
    expect(estimateBuy(k, buys(4), NOW)).toBeNull();
    expect(estimateBuy(k, buys(5), NOW)!.uroven).toBe(5);
    // 4 nefunkční + 1 funkční prodej = 5 kusů značky → stačí; jen funkční prodeje (žádný nefunkční) ne.
    expect(estimateBuy(k, buys(4), NOW, [comp(2000, { rada: null, kalibr: null })])).not.toBeNull();
    expect(estimateBuy(k, [], NOW, Array.from({ length: 8 }, () => comp(2000)))).toBeNull();
  });

  it('konečná cena: víc fotek = vyšší cena (sklon naučený z dat), srovnávací kusy přepočtené na fotky kandidáta', () => {
    const k = cand({ rada: null, kalibr: null, strojek: 'NEZNAMY' });
    // Prodané nefunkční: se 2 fotkami ~300 Kč, s 10 fotkami ~900 Kč.
    const buys = Array.from({ length: 30 }, (_, i) => comp(i % 2 ? 300 + i : 900 + i, { rada: null, kalibr: null, fotek: i % 2 ? 2 : 10 }));
    const few = estimateBuy({ ...k, fotek: 2 }, buys, NOW)!, many = estimateBuy({ ...k, fotek: 10 }, buys, NOW)!, unknown = estimateBuy(k, buys, NOW)!;
    expect(few.p50).toBeLessThan(unknown.p50);
    expect(many.p50).toBeGreaterThan(unknown.p50);
  });
});

describe('verdikt', () => {
  const sold = [comp(4000, { zdroj: 'VLASTNI' }), comp(4200), comp(3900), comp(4100), comp(4300), comp(4000), comp(3950), comp(4150)];
  const data = (o: Partial<ValuateData> = {}): ValuateData => ({ sold, asks: [], buys: [], askRatio: null, ...o });

  it('VYHODNE podle středního prodeje (≥ cíl) a spodního (≥ 0); NA_HRANE když střední ≥ 0', () => {
    // Prodeje 2 500–4 500 Kč: spodní ~3 000, střední ~3 500.
    const wide = [2500, 3000, 3000, 3500, 3500, 3500, 4000, 4000, 4500].map(c => comp(c));
    const v = (cena: number) => valuate(cand({ cenaKupTedCzk: cena, cenaCzk: cena }), data({ sold: wide }), A, NOW);
    const cheap = v(500);
    // Dřív by to bylo NA_HRANE: při spodní ceně zbyde míň než cíl, při střední víc.
    expect(cheap.ziskNizky!).toBeLessThan(A.cilZisk);
    expect(cheap.ziskStredni!).toBeGreaterThanOrEqual(A.cilZisk);
    expect(cheap.verdikt).toBe('VYHODNE');
    const mid = v(1200);
    expect(mid.ziskStredni!).toBeGreaterThanOrEqual(0);
    expect(mid.ziskStredni!).toBeLessThan(A.cilZisk);
    expect(mid.verdikt).toBe('NA_HRANE');
    expect(v(2000).verdikt).toBe('NEVYHODNE');
  });

  it('VYHODNE jen když ani spodní odhad není prodělek', () => {
    // Úzký střed, ale hluboký spodní konec: střední zisk ≥ cíl, spodní < 0 → jen NA_HRANE.
    const skew = [300, 400, 500, 4000, 4000, 4000, 4100, 4100].map(c => comp(c));
    const v = valuate(cand({ cenaKupTedCzk: 300, cenaCzk: 300 }), data({ sold: skew }), A, NOW);
    expect(v.ziskStredni!).toBeGreaterThanOrEqual(A.cilZisk);
    expect(v.ziskNizky!).toBeLessThan(0);
    expect(v.verdikt).toBe('NA_HRANE');
  });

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

  it('aukce: konečná cena z prodaných nefunkčních kusů; max. příhoz nechá cílový zisk při středním prodeji a nulu při spodním', () => {
    const buys = [comp(600), comp(650), comp(700)];
    const v = valuate(cand({ format: 'AUKCE', cenaCzk: 50, cenaKupTedCzk: null }), data({ buys }), A, NOW);
    expect(v.konecnaZnama).toBe(true);
    // 3 nefunkční za ~650: odhad u nich, jen mírně stažený ke sdruženému modelu (funkční ~4 000 × posun stavu).
    expect(v.konecna).toBeGreaterThanOrEqual(650);
    expect(v.konecna).toBeLessThan(850);
    // S víc nefunkčními kusy rozhodují ony.
    const many = valuate(cand({ format: 'AUKCE', cenaCzk: 50, cenaKupTedCzk: null }), data({ buys: Array.from({ length: 4 }, () => buys).flat() }), A, NOW);
    expect(many.konecna).toBeLessThan(v.konecna);
    expect(Math.abs(many.konecna - 650)).toBeLessThan(30);
    const k = cand();
    const cost = (s: number) => A.servis + s * 0.22;
    const at = (p: number) => ({ stred: v.prodej!.stred - cost(v.prodej!.stred) - landed(k, p), nizky: v.prodej!.nizky - cost(v.prodej!.nizky) - landed(k, p) });
    expect(at(v.maxPrihoz!).stred).toBeGreaterThanOrEqual(A.cilZisk - 1);
    expect(at(v.maxPrihoz!).nizky).toBeGreaterThanOrEqual(-1);
    // O korunu víc už jedna z podmínek neplatí (max. příhoz je opravdu nejvyšší).
    const over = at(v.maxPrihoz! + 2);
    expect(over.stred < A.cilZisk || over.nizky < 0).toBe(true);
    expect(v.ziskNizky).not.toBeNull();
  });

  it('aukce: šance = P(konečná cena ≤ max. příhoz) z odhadu konečné ceny a jejího rozptylu → verdikt a důvod', () => {
    const k = cand({ format: 'AUKCE', cenaCzk: 50, cenaKupTedCzk: null });
    // max. příhoz tu vychází ~1 200 Kč (střední prodej ~4 000 Kč − servis − 22 % − cíl 1 000).
    const max = valuate(k, data({ buys: [comp(600), comp(650), comp(700)] }), A, NOW).maxPrihoz!;
    const good = valuate(k, data({ buys: [300, 400, 500, 600, 700, 800, 900, 1000].map(c => comp(c)) }), A, NOW);
    expect(Math.abs(good.maxPrihoz! - max)).toBeLessThan(150); // prodejní odhad bere v potaz i nefunkční kusy (přepočtené)
    expect(good.sance!).toBeGreaterThanOrEqual(MIN_SANCE_VYHODNE);
    expect(good.verdikt).toBe('VYHODNE');
    const pct = Math.round(good.sance! * 100);
    expect(good.duvod).toBe(`přihoď max ${good.maxPrihoz!.toLocaleString('cs-CZ')} Kč — tolik nebo míň stálo ${pct} % podobných aukcí`);
    expect(sanceFromDuvod(good.duvod)).toBe(pct / 100);
    // Konečné ceny kolem 2 500: šance malá, ale ne nulová → nanejvýš NA_HRANE („jen").
    const thin = valuate(k, data({ buys: [1000, 2500, 2600, 2700, 2800, 2900].map(c => comp(c)) }), A, NOW);
    expect(thin.sance!).toBeGreaterThanOrEqual(MIN_SANCE_NA_HRANE);
    expect(thin.sance!).toBeLessThan(MIN_SANCE_VYHODNE);
    expect(thin.verdikt).toBe('NA_HRANE');
    expect(thin.duvod).toContain('jen');
    // Pod MIN_SANCE_NA_HRANE už ani „na hraně" — výhra nepravděpodobná.
    const none = valuate(k, data({ buys: Array.from({ length: 12 }, (_, i) => comp(3000 + i * 100)) }), A, NOW);
    expect(none.sance!).toBeLessThan(MIN_SANCE_NA_HRANE);
    expect(none.verdikt).toBe('NEVYHODNE');
    expect(none.duvod).toMatch(/výhra je nepravděpodobná|žádná z \d+ podobných aukcí/);
    expect(sanceFromDuvod(none.duvod)).toBe(Math.round(none.sance! * 100) / 100);
    // Příhoz už nad max. příhozem → nepřihazovat.
    const late = valuate({ ...k, cenaCzk: max + 100 }, data({ buys: [600, 650, 700].map(c => comp(c)) }), A, NOW);
    expect(late.verdikt).toBe('NEVYHODNE');
    expect(late.duvod).toContain('nad max. příhozem');
  });

  it('šance: jen kusy, které skončily aspoň na dnešním příhozu; vážené stářím; málo dat = opatrně', () => {
    const c = (cena: number, d = 0) => comp(cena, { kdy: daysAgo(d) });
    expect(winChance([c(100), c(200), c(300)], 250, 0, NOW)).toBeCloseTo(2 / (3 + CHANCE_PRIOR), 3);
    // Dnešní příhoz 150 → kus za 100 už nic neříká.
    expect(winChance([c(100), c(200), c(300)], 250, 150, NOW)).toBeCloseTo(1 / (2 + CHANCE_PRIOR), 3);
    expect(winChance([c(100)], 250, 500, NOW)).toBe(0);
    // Starý levný kus (2 roky) váží 1/16 → šance malá.
    expect(winChance([c(100, 720), c(400, 0)], 250, 0, NOW)).toBeLessThan(0.05);
  });

  it('cílový zisk nevyjde ani zadarmo → důvod říká proč', () => {
    const lowSold = [1000, 1100, 1200, 1300, 1400].map(c => comp(c));
    const v = valuate(cand({ format: 'AUKCE', cenaCzk: 1, cenaKupTedCzk: null }), data({ sold: lowSold, buys: [100, 150, 200].map(c => comp(c)) }), A, NOW);
    expect(v.maxPrihoz).toBe(0);
    expect(v.verdikt).toBe('NEVYHODNE');
    expect(v.duvod).toContain('nezbyde po servisu a poplatcích cílový zisk');
  });

  it('aukce bez odhadu konečné ceny: žádný zisk z dnešního příhozu, jen max. příhoz a nanejvýš NA_HRANE', () => {
    const v = valuate(cand({ format: 'AUKCE', cenaCzk: 1, cenaKupTedCzk: null }), data(), A, NOW);
    expect(v.konecnaZnama).toBe(false);
    expect(v.ziskNizky).toBeNull();
    expect(v.sance).toBeNull();
    expect(v.maxPrihoz).toBeGreaterThan(1);
    expect(v.verdikt).toBe('NA_HRANE');
    expect(v.duvod).toContain('přihazuj nejvýš do');
  });

  it('aukce s odhadem konečné ceny nad limitem, ale s příhozem pod ním → rozhoduje šance, ne NAD_LIMIT', () => {
    const k = cand({ format: 'AUKCE', cenaCzk: 50, cenaKupTedCzk: null });
    const buys = [500, 600, 3500, 3600, 3700].map(c => comp(c));
    const v = valuate(k, data({ buys }), A, NOW);
    expect(v.nakup).toBeGreaterThan(A.limitCzk);
    expect(v.sance).not.toBeNull();
    expect(v.verdikt).not.toBe('NAD_LIMIT');
    // Kup teď nad limitem zůstává NAD_LIMIT.
    expect(valuate(cand({ cenaKupTedCzk: 3100, cenaCzk: 3100 }), data(), A, NOW).verdikt).toBe('NAD_LIMIT');
  });

  it('kus bez uvedeného stavu: konečná cena z prodaných kusů bez stavu, nižší jistota, „ověř"', () => {
    const k = cand({ stav: 'NEZNAMY', format: 'AUKCE', cenaCzk: 50, cenaKupTedCzk: null });
    const buys = [comp(100), comp(120), comp(140)];          // nefunkční — u kusu bez stavu se nepoužijí
    const buysNeznamy = [comp(900), comp(1000), comp(1100)];
    const v = valuate(k, data({ buys, buysNeznamy }), A, NOW);
    // Kus bez stavu se řídí prodanými kusy bez stavu (~1 000), nefunkční nefunkčními (~120) — každý stažený
    // ke sdruženému modelu jen tolik, kolik jeho 3 kusy nestačí.
    expect(v.konecna).toBeGreaterThan(900);
    expect(v.konecna).toBeLessThan(1500);
    expect(v.duvod).toMatch(/^stav neuveden — ověř/);
    const broken = valuate({ ...k, stav: 'NEFUNKCNI' }, data({ buys, buysNeznamy }), A, NOW);
    expect(broken.konecna).toBeGreaterThanOrEqual(120);
    expect(broken.konecna).toBeLessThan(250);
    const kt = (stav: Candidate['stav']) => valuate(cand({ stav }), data(), A, NOW).jistota;
    expect(kt('NEZNAMY')).toBe(Math.round(kt('NEFUNKCNI') * NEZNAMY_JISTOTA_F));
  });

  it('hrubý odhad (jen značka, nabídky) se jako VYHODNE neukáže', () => {
    const asks = [5000, 5200, 5400, 5600].map(c => comp(c, { zdroj: 'NABIDKA', rada: null, kalibr: null }));
    const v = valuate(cand({ rada: null, kalibr: null, jistotaModelu: 0.4, cenaKupTedCzk: 100, cenaCzk: 100 }), data({ sold: [], asks }), A, NOW);
    expect(v.verdikt).toBe('NA_HRANE');
    expect(v.duvod).toContain('nabízených cen');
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

describe('srovnávací data z řádků', () => {
  const r = (o: Partial<CompRow>): CompRow => ({
    stav: 'PRODANO', stav_kod: 'POUZITE', zdroj: 'AUKRO', format: 'AUKCE', prodejce: 'p', nazev: 'Prim', strojek: 'RUCNI',
    model_znacka: 'prim', model_rada: null, model_kalibr: null, konecna_cena_czk: 1500, uzavreno_kdy: daysAgo(3), naposledy_videno: daysAgo(3),
    cena_czk: 1500, cena_kup_ted: null, zakazka_id: null, ...o,
  });
  it('funkční = prodej, nefunkční = nákup, bez stavu = obojí (prodej s vahou 0,5); vlastní flipy', () => {
    const c = compsFromRows([
      r({ nazev: 'a' }), r({ nazev: 'b', stav_kod: 'NEFUNKCNI', konecna_cena_czk: 300 }), r({ nazev: 'c', stav_kod: 'NEZNAMY', konecna_cena_czk: 1900 }),
      r({ nazev: 'd', stav_kod: 'POSKOZENO' }), r({ nazev: 'e', stav: 'AKTIVNI', format: 'KUP_TED', cena_kup_ted: 2200 }),
    ], [{ text: 'Prim Sport 2', prodej: 1600, prodejKdy: daysAgo(30), nakup: 170, nakupKdy: daysAgo(60) }]);
    expect(c.sold.map(x => `${x.zdroj}:${x.cena}`).sort()).toEqual(['AUKRO:1500', 'AUKRO_BEZ_STAVU:1900', 'VLASTNI:1600']);
    expect(c.buys.map(x => x.cena).sort((a, b) => a - b)).toEqual([170, 300]);
    expect(c.buysNeznamy.map(x => x.cena)).toEqual([1900]);
    expect(c.asks.map(x => x.cena)).toEqual([2200]);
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
    // Stav neuveden = kandidát taky (s poznámkou „ověř"); řemen s neuvedeným stavem je díl.
    const unk = await row({ nazev: 'Prim Sport kal. 66', stav_kod: 'NEZNAMY', cena: 300, cena_czk: 300, cena_kup_ted: 300, detail_kdy: NOW });
    const strap = await row({ nazev: '18mm pryžový řemen světle hnědý !!!', stav_kod: 'NEZNAMY' });

    const r = await radarValuate(3000, NOW);
    expect(r.quartz).toBe(1);
    expect(await prisma.radarNabidka.findUnique({ where: { id: q.id } })).toBeNull();

    const v = (await prisma.radarNabidka.findUnique({ where: { id: k.id } }))!;
    expect(v.model_klic).toBe('prim|sport|66');
    expect(v.odhad_pocet).toBe(5);
    expect(v.odhad_prodej_stred!).toBeLessThan(4300); // 9 000 (starší výpis téhož kusu) se nepočítá
    expect(v.verdikt).toBe('VYHODNE');
    expect(v.oceneno_kdy?.getTime()).toBe(NOW.getTime());
    expect((await prisma.radarNabidka.findUnique({ where: { id: lot.id } }))!.verdikt).toBe('MIMO');
    const u = (await prisma.radarNabidka.findUnique({ where: { id: unk.id } }))!;
    expect(u.verdikt).not.toBeNull();
    expect(u.duvod).toMatch(/^stav neuveden — ověř/);
    expect(u.jistota!).toBeLessThan(v.jistota!);
    const s = (await prisma.radarNabidka.findUnique({ where: { id: strap.id } }))!;
    expect(s.druh).toBe('DIL');
    expect(s.verdikt).toBe('MIMO');
    expect(r.kandidatu).toBe(4); // k, konvolut, stav neuveden, řemen (quartz smazán)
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

describe('sanceFromDuvod', () => {
  it('čte šanci z textu, který píše valuate', async () => {
    const { sanceFromDuvod } = await import('@/lib/radar/valuation');
    expect(sanceFromDuvod('přihoď max 620 Kč — tolik nebo míň stálo 40 % podobných aukcí')).toBe(0.4);
    expect(sanceFromDuvod('stav neuveden — ověř; přihoď max 1 200 Kč — tolik nebo míň stálo jen 12 % podobných aukcí')).toBe(0.12);
    expect(sanceFromDuvod('max. příhoz 300 Kč — žádná z 7 podobných aukcí neskončila tak nízko')).toBe(0);
    expect(sanceFromDuvod('dámské hodinky')).toBeNull();
    expect(sanceFromDuvod(null)).toBeNull();
  });
});
