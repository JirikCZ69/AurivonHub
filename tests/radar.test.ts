/**
 * Watch Radar — sběr dat. Vzorky v tests/fixtures/radar jsou skutečné odpovědi Aukra a eBay (2026-12-01),
 * zkrácené a bez osobních údajů (ID uživatelů, přihazující).
 */
import fs from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import prisma from '@/lib/prisma';
import {
  aukroBuyerFee, aukroCondition, aukroImages, aukroMovement, aukroOutcome, aukroShipping, conditionFromText, fromAukroSearch, fromEbay,
  isFashionQuartz, movementFromDescription, movementFromText, withCzk,
  type AukroDetail, type AukroSearchItem, type EbayItem, type RadarVstup,
} from '@/lib/radar/normalize';
import { brandOf, druhOf, missingFromDescription, modelLabel, recognize } from '@/lib/radar/model';

const FIX = path.resolve(import.meta.dirname, 'fixtures', 'radar');
const load = <T,>(f: string) => JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8')) as T;
const search = load<{ hodinky: AukroSearchItem[]; starozitne: AukroSearchItem[] }>('aukro_search.json');
const soldDetail = load<AukroDetail>('aukro_detail_sold.json');
const ebay = load<{ total: number; items: EbayItem[] }>('ebay_search.json');

// ── Síť je v testech vždy podvržená ──────────────────────────────────────
const net = vi.hoisted(() => ({
  pages: {} as Record<string, unknown[][]>,
  details: {} as Record<string, unknown>,
  down: false,
  ebayItems: [] as unknown[],
}));
vi.mock('@/lib/radar/aukroClient', async orig => {
  const real = await orig<typeof import('@/lib/radar/aukroClient')>();
  return {
    ...real,
    aukroSearchPage: vi.fn(async (sekce: string, page: number) => {
      if (net.down) throw new real.AukroUnavailable('Aukro vrátilo chybu 503', 503);
      const pages = net.pages[sekce] ?? [[]];
      return { items: pages[page] ?? [], page, totalPages: pages.length, totalElements: pages.flat().length };
    }),
    aukroDetail: vi.fn(async (id: string) => {
      if (net.down) throw new real.AukroUnavailable('Aukro vrátilo chybu 503', 503);
      return (net.details[id] as never) ?? null;
    }),
  };
});
vi.mock('@/lib/ebay', () => ({ browseSearch: vi.fn(async () => ({ total: net.ebayItems.length, items: net.ebayItems })) }));
vi.mock('@/lib/cnb', () => ({ eurRate: vi.fn(async () => 25) }));

// ── Rozpoznání modelu (nálezy z DB 2026-12-15) ───────────────────────────

describe('rozpoznání značky', () => {
  it('nové značky z titulků bez značky, i sovětské a v azbuce / „CTAPT"', () => {
    expect(brandOf('Náramkové hodinky MOSKVA')).toBe('moskva');
    expect(brandOf('Hodinky START, CTAPT')).toBe('start');
    expect(brandOf('Ruské hodinky Start')).toBe('start');
    expect(brandOf('SPORTIVNIE - NÁDHERNÉ SOVĚTSKÉ PÁNSKÉ HODINKY')).toBe('sportivnye');
    expect(brandOf('SIGNAL - pánské náramkové hodinky s budíčkem')).toBe('signal');
    expect(brandOf('Signal světlo, nepoužité')).toBe(null); // „signal" samo je obecné slovo
    expect(brandOf('Aukce start od 1 Kč, hodinky')).toBe(null);
    expect(brandOf('Hodinky Signal CCCP')).toBe('signal');
    expect(brandOf('Vojenské letecké hodinky PRIMOSA SWIS MADE')).toBe('primosa'); // ne Prim
    expect(brandOf('Hodinky Meister Anker')).toBe('meister anker');
    expect(brandOf('Staré hodinky Урал')).toBe('ural');
  });
  it('název má přednost před chybným parametrem zdroje; neznámá skutečná značka z parametru projde', () => {
    expect(brandOf('Hodinky Edox Delfin', 'Seiko')).toBe('edox');
    expect(brandOf('Hodinky POLJOT', 'Prim')).toBe('poljot');
    expect(brandOf('Pánské hodinky', 'PRIM')).toBe('prim');
    expect(brandOf('Hodinky Pacific Diver', 'Luminox')).toBe('luminox');
    expect(brandOf('Hodinky', 'Geneve')).toBe(null);
    expect(brandOf('Sláva hodinkám', 'DOXA')).toBe('doxa');
  });
  it('Prim podle jednoznačné přezdívky, jen když jiná značka chybí', () => {
    expect(brandOf('Hodinky Spartak')).toBe('prim');
    expect(brandOf('Hodinky LIP vzor pro PRIM SPARTAK')).toBe('lip');
  });
});

describe('druh: díly, konvoluty, přívěsky', () => {
  it('díl za značkou s popisem celých hodinek = hodinky', () => {
    expect(druhOf('pánské RAKETA USSR , zlacený číselník, datum, NENOŠENÉ')).toBe('HODINKY');
    expect(druhOf('PRIM SPORT, nádherné, průměr 3,7 cm, originální roztahovací náramek')).toBe('HODINKY');
    expect(druhOf('Fortis Swiss vintage – černý ciferník, malá vteřinovka, 34 mm')).toBe('HODINKY');
    expect(druhOf('Seiko Automatic DX,Day,Date 17j Non Working Lime Green Dial')).toBe('HODINKY');
    expect(druhOf('Nádherné Prim v krabičke stroj ZJS, funkční')).toBe('HODINKY');
  });
  it('skutečné díly zůstanou díly', () => {
    expect(druhOf('Seiko 7009 8740 Gehäuse mit Glas/ Armband/ Dichtung')).toBe('DIL');
    expect(druhOf('číselník Prim ø 286 , č. P46 !!!')).toBe('DIL');
    expect(druhOf('PRIM SPORT I ocelové pouzdro')).toBe('DIL');
    expect(druhOf('POLJOT - DEN+DATUM STROJ S ČÍSELNÍKEM NA SOVĚTSKÉ MECHANICKÉ HODINKY')).toBe('DIL');
    expect(druhOf('UMF_RUHLA_! BOMBA !PŮVODNÍ STARÁ KRABIČKA se záručním LISTEM! DDR')).toBe('DIL');
    expect(druhOf('PRIM + krabička top. č.3')).toBe('HODINKY');
    expect(druhOf('1958 PRIM KAL. 50, TYP 010, KRABIČKA, ZÁRUČÁK, TOP')).toBe('HODINKY');
  });
  it('víc kusů', () => {
    expect(druhOf('PABĚDA - MIX - 4 KUSY - SOVĚTSKÉ NÁRAMKOVÉ MECHANICKÉ HODINKY')).toBe('KONVOLUT');
    expect(druhOf('hodinky poljot raketa moskva slava pobeda gub atd nezkoušeny na nd')).toBe('KONVOLUT');
    expect(druhOf('Náramkové hodinky Delbana a Junghans')).toBe('KONVOLUT');
    expect(druhOf('2x RUSKÉ HODINKY (S1638)')).toBe('KONVOLUT');
    expect(druhOf('Retro dámské a pánské hodinky')).toBe('KONVOLUT');
    expect(druhOf('č.P1 - 1x staré náramkové hodinky POBĚDA')).toBe('HODINKY');
    expect(druhOf('Vzácné exportní hodinky PRIM MEISTER ANKER 17 jewels')).toBe('HODINKY');
    expect(druhOf('Staré sovětské hodinky RAKETA 16 jewels + originální řemínek LENINGRAD')).toBe('HODINKY');
  });
  it('přívěskové / na krk a dámské v 2. pádě', () => {
    expect(druhOf('Retro Hodinky Chaika na krk !!!')).toBe('KAPESNI');
    expect(druhOf('Přívěskové hodinky ZARJA')).toBe('KAPESNI');
    expect(druhOf('Kompletní sběratelský set dámských mechanických hodinek Glashütte')).toBe('DAMSKE');
  });
});

describe('chybějící díl v popisu', () => {
  it('rozměr „bez korunky" není chybějící korunka', () => {
    for (const s of ['***Funkčné*** Rozmer bez korunky: 32 mm Stav: viď reálne foto', 'Pouzdro bez korunky má rozměry 37,5 x 40,5 mm, řemínek je součástí',
      'Průměr pouzdra: 34 mm (bez korunky)', '44mm bez korunky', 'Šíře bez korunky 42 mm', 'Velikost pouzdra: 48 x 15,5 bez korunky/Tlačítka',
      'Vše viz fotografie, rozměr pouzdra bez korunky cca 42 x 33 mm'])
      expect(missingFromDescription(s)).toBeNull();
  });
  it('díl v jiné části věty / v nejisté větě se nepočítá', () => {
    expect(missingFromDescription('funkční, 17 jewels, škrábanec na sklíčku, chybí jedna osička k pásku')).toBeNull();
    expect(missingFromDescription('Sklíčko nové, bez škrábanců, pod sklíčkem chybí prachovka')).toBeNull();
    expect(missingFromDescription('Stav odpovídá stáří, některé kusy jsou nekompletní')).toBeNull();
  });
  it('skutečně chybějící díl zůstane jistý', () => {
    for (const s of ['Hodinky jsou bez korunky, funkčnost nebyla ověřena', 'Nefunkční, chybí zadní víčko', 'Jedny kompletní, druhé bez korunky a nepokoje',
      'Náramkové hodinky PRIM, nefunkční, rozměr: 37x34mm, chybí natahovací korunka s hřídelkou, stav viz foto', 'PRODÁVÁM HODINKY PRIM BEZ SKLÍČKA'])
      expect(missingFromDescription(s)?.jiste).toBe(true);
  });
});

describe('řady ostatních značek', () => {
  it('cenově odlišné řady jen z názvu', () => {
    expect(recognize('Legendární mechanické hodinky Poljot Chronograph 3133').rada).toBe('chronograf');
    expect(recognize('POLJOT s budíčkem staré pánské hodinky').rada).toBe('budik');
    expect(recognize('17. náramkové hodinky Glashütte SPEZIMATIC, funkční').rada).toBe('spezimatic');
    expect(recognize('Prodam sovetske hodinky Raketa 2623H Polar').rada).toBe('24h');
    expect(recognize('Zlacene hodinky 18K OMEGA SEAMASTER').rada).toBe('seamaster');
    expect(recognize('Ruhla - Chronograf velice pěkné').rada).toBe('chronograf');
    expect(recognize('Starožitné zlaté hodinky-POBEDA-14K').rada).toBe('zlato');
    expect(recognize('Luxusní zlaté POLJOT Automatic 29 Jewels (Au 20)').rada).toBe(null); // pozlacení, ne ryzost
    expect(recognize('Hodinky Pobeda', 'Krásné hodinky, podobné jako Omega Seamaster').rada).toBe(null);
    expect(recognize('Poljot Chronograph 3133').jistota).toBe(0.7);
  });
  it('popisek', () => {
    expect(modelLabel({ znacka: 'poljot', rada: 'budik', kalibr: null })).toBe('Poljot s budíkem');
    expect(modelLabel({ znacka: 'omega', rada: 'de ville', kalibr: null })).toBe('Omega De Ville');
    expect(modelLabel({ znacka: 'glashutte', rada: 'spezimatic', kalibr: null })).toBe('Glashütte Spezimatic');
    expect(modelLabel({ znacka: 'prim', rada: 'sport', kalibr: '66' })).toBe('Prim Sport (kal. 66)');
  });
  it('překlep quartzu, ale ne při rozporu s mechanikou', () => {
    expect(recognize('Hodinky Prim qwartz, pouzdro ,funglovka').quartz).toBe(true);
    expect(recognize('Stare quarts mechanicke Hodinky Timex vzácné').quartz).toBe(false);
  });
});

// ── Text ─────────────────────────────────────────────────────────────────

describe('stav a strojek z textu', () => {
  it.each([
    ['Hodinky Prim - nefunkční', 'NEFUNKCNI'],
    ['PRIM Spartak, nejde, na díly', 'NEFUNKCNI'],
    ['Seiko 5 automatic – chodí, ale zastavuje se', 'NEFUNKCNI'],
    ['Seiko 6309 for parts or repair', 'NEFUNKCNI'],
    ['Herrenuhr läuft nicht, Bastler', 'NEFUNKCNI'],
    ['Prim po servisu, jde přesně', 'OPRAVENE'],
    ['Prim Orlík funkční', 'POUZITE'],
    ['Hodinky stojí za pozornost, krásný stav', null],     // „stojí" není „nejde"
    ['Prim netestováno, funkční asi ano', null],             // netestováno = nevíme
    ['Hodinky Prim, rok 1967', null],
  ])('%s → %s', (t, kod) => expect(conditionFromText(t)).toBe(kod));

  it.each([
    ['Seiko 5 automatic 21 jewels', 'AUTOMAT'],
    ['Prim ruční nátah 17 kamenů', 'RUCNI'],
    ['Seiko Kinetic 5M62 automatic', 'QUARTZ'],              // rotor, ale quartz
    ['Casio digitální', 'QUARTZ'],
    ['Prim, krémový ciferník', null],                        // „krém" není „křemenný"
    ['Hodinky na baterii', 'QUARTZ'],
  ])('%s → %s', (t, s) => expect(movementFromText(t)).toBe(s));
});

describe('popis a módní značky (nálezy ze skutečného běhu 2026-12-01)', () => {
  it('popis: quartz má přednost před „automatické…"; „nepotřebuje baterii" není quartz', () => {
    expect(movementFromDescription('Originální německé rádiem řízené hodinky Junghans Mega, automatické nastavení času')).toBe('QUARTZ');
    expect(movementFromDescription('Krásné hodinky, automatické nastavení data')).toBe(null);
    expect(movementFromDescription('Mechanické hodinky s automatickým nátahem, nepotřebují baterii')).toBe('AUTOMAT');
    expect(aukroMovement([], 'Junghans Mega', 'rádiem řízené hodinky, automatické nastavení')).toBe('QUARTZ');
    expect(aukroMovement([], 'Seiko 5 automatic', 'baterie není potřeba')).toBe('AUTOMAT'); // název vyhrává
  });
  it('zkratky a varianty z inzerátů', () => {
    expect(conditionFromText('Pánské hodinky JVD Titanium – nefunkční na ND')).toBe('NEFUNKCNI');
    expect(conditionFromText('FESTINA hodinky na ND alebo na opravu')).toBe('NEFUNKCNI');
    expect(conditionFromText('Hodinky nefungují, stav viz foto')).toBe('NEFUNKCNI');
    expect(conditionFromText('PRIM - konvolut 6 ks na opravu, na náhradné diely')).toBe('NEFUNKCNI'); // slovensky
    expect(conditionFromText('Hodinky nejdú, stav viď foto')).toBe('NEFUNKCNI');
    expect(movementFromText('Junghans Mega – Rádiem řízené (NA OPRAVU)')).toBe('QUARTZ');
    expect(conditionFromText('Funkčnost neznámá, stav jako na foto')).toBe(null);
  });
  it('módní quartz značky pryč, s výslovným automatem zůstanou', () => {
    expect(isFashionQuartz('Casio', 'Casio Edifice')).toBe(true);
    expect(isFashionQuartz(null, '5 dřevěných hodinek HOLZKERN Premium (vadné strojky)')).toBe(true);
    expect(isFashionQuartz('Swatch', 'Swatch Sistem51 automatic')).toBe(false);
    expect(isFashionQuartz('Seiko', 'Seiko 5')).toBe(false);
    expect(isFashionQuartz('PRIM', 'Prim Spartak')).toBe(false);
  });
});

describe('poplatek kupujícího na Aukru', () => {
  it('pevná část + procento, nejvýš limit', () => {
    expect(aukroBuyerFee(20)).toBe(6);
    expect(aukroBuyerFee(1000)).toBe(55);
    expect(aukroBuyerFee(50_000)).toBe(500);
    expect(aukroBuyerFee(1000, { chargeOnDealRatePercents: 4, actualFixedPrice: { amount: 10 }, actualPriceLimit: { amount: 30 } })).toBe(30);
  });
});

// ── Aukro ────────────────────────────────────────────────────────────────

describe('Aukro výpis', () => {
  const rows = search.hodinky.map(it => ({ it, v: fromAukroSearch(it, 'hodinky') }));

  it('quartz a nehodinkové kategorie se neukládají', () => {
    for (const { it, v } of rows) {
      const quartz = (it.attributes ?? []).some(a => a.attributeId === 2 && a.attributeValueId === 3);
      const cats = (it.categoryPath ?? []).map(c => c.id);
      const watchCat = cats.some(c => [90721, 90722, 90725].includes(c));
      if (!watchCat) expect(v).toEqual({ skip: 'kategorie' }); // dámské, dětské, příslušenství
      else if (quartz) expect(v).toEqual({ skip: 'quartz' });
    }
    expect(rows.some(r => !('skip' in r.v))).toBe(true);
  });

  it('nefunkční parametr → NEFUNKCNI, cena, doprava a formát sedí s daty Aukra', () => {
    for (const { it, v } of rows) {
      if ('skip' in v) continue;
      expect(v.stav_kod).toBe('NEFUNKCNI');
      expect(v.mena).toBe('CZK');
      expect(v.cena).toBe(it.price!.amount);
      if (it.priceWithShipping?.amount != null) expect(v.postovne).toBeCloseTo(it.priceWithShipping.amount - it.price!.amount!, 2);
      expect(v.format).toBe(it.auction ? (it.buyNowActive ? 'AUKCE_KUP_TED' : 'AUKCE') : 'KUP_TED');
      expect(v.url).toMatch(/^https:\/\/aukro\.cz\/[a-z0-9-]+-\d+$/);
      expect(v.konec).toBeInstanceOf(Date);
    }
  });

  it('starožitnosti: bez parametru stavu rozhoduje text; Prim se pozná ze značky', () => {
    const vs = search.starozitne.map(it => fromAukroSearch(it, 'starozitne')).filter((v): v is RadarVstup => !('skip' in v));
    expect(vs.length).toBeGreaterThan(10);
    for (const v of vs) expect(v.stav_kod).toBe(conditionFromText(v.nazev) ?? 'NEZNAMY');
    expect(vs.some(v => v.znacka_zdroj === 'PRIM')).toBe(true);
  });

  it('parametr „Použité" + text „nejde" → nefunkční; parametr „Nefunkční" vyhraje nad textem', () => {
    expect(aukroCondition([{ attributeId: 48, attributeValueId: 2, attributeValue: 'Použité' }], 'Prim nejde').kod).toBe('NEFUNKCNI');
    expect(aukroCondition([{ attributeId: 48, attributeValueId: 4 }], 'Prim funkční').kod).toBe('NEFUNKCNI');
    expect(aukroCondition([{ attributeId: 48, attributeKey: '5' }], 'Prim').kod).toBe('OPRAVENE'); // detail posílá attributeKey
  });

  it('skončená aukce s 5 přihazujícími → PRODANO za konečnou cenu', () => {
    expect(aukroOutcome(soldDetail)).toEqual({ stav: 'PRODANO', cena: 281, ks: 1 });
    expect(aukroOutcome({ ...soldDetail, soldQuantity: 0 })).toEqual({ stav: 'NEPRODANO' });
    expect(aukroOutcome({ ...soldDetail, state: 'ACTIVE' }).stav).toBe('AKTIVNI');
    expect(aukroOutcome(null)).toEqual({ stav: 'ZMIZELO' });
  });

  it('detail: fotky v největší velikosti jen z CDN Aukra, doprava bez osobního převzetí', () => {
    const imgs = aukroImages(soldDetail);
    expect(imgs.length).toBeGreaterThan(0);
    for (const u of imgs) expect(u).toMatch(/^https:\/\/cdn\.aukro\.cz\/images\/.+\/730x548\//);
    const ship = aukroShipping(soldDetail);
    expect(ship).toBeGreaterThan(0);
  });
});

// ── eBay ─────────────────────────────────────────────────────────────────

describe('eBay', () => {
  const vs = ebay.items.map(i => ({ i, v: fromEbay(i) }));

  it('quartz pryč, nefunkční kusy s cenou v EUR', () => {
    for (const { i, v } of vs) {
      if (/\b(quartz|quarz)\b/i.test(i.title) && !/automat/i.test(i.title)) expect(v).toEqual({ skip: 'quartz' });
      if ('skip' in v) continue;
      expect(v.stav_kod).toBe('NEFUNKCNI');
      expect(v.mena).toBe('EUR');
      expect(v.url).toMatch(/^https:\/\/([\w-]+\.)*ebay\.[a-z.]+\//);
    }
  });

  it('mimo EU → DPH 21 % v ceně až k vám', () => {
    const v = vs.map(x => x.v).find((x): x is RadarVstup => !('skip' in x) && x.dovoz_dph && x.postovne != null)!;
    expect(v).toBeTruthy();
    const czk = withCzk(v, 25);
    expect(czk.celkem_czk).toBeCloseTo((v.cena + v.postovne!) * 1.21 * 25, 1);
  });
});

// ── Sběr (DB + podvržená síť) ────────────────────────────────────────────

const item = (id: number, over: Partial<AukroSearchItem> = {}): AukroSearchItem => ({
  itemId: id, itemName: `Hodinky Prim ${id} nefunkční`, seoUrl: 'hodinky-prim', categoryPath: [{ id: 90721, name: 'Pánské hodinky' }],
  auction: true, buyNowActive: false, price: { amount: 300, currency: 'CZK' }, priceWithShipping: { amount: 389, currency: 'CZK' },
  attributes: [{ attributeId: 48, attributeValueId: 4, attributeValue: 'Nefunkční / na díly' }],
  endingTime: new Date(Date.now() + 86400_000).toISOString(), buyersCountRelative: 2, ...over,
});

describe('sběr', () => {
  beforeEach(async () => {
    await prisma.radarNabidka.deleteMany();
    await prisma.radarBeh.deleteMany();
    net.down = false; net.pages = {}; net.details = {}; net.ebayItems = [];
  });

  it('průchod uloží nabídky; druhý průchod je aktualizuje a chybějící pošle ke kontrole', async () => {
    const { aukroSweep } = await import('@/lib/radar/collector');
    net.pages = { hodinky: [[item(1001), item(1002)]], starozitne: [[]] };
    const a = await aukroSweep();
    expect(a).toMatchObject({ ok: true, found: 2, fresh: 2, missing: 0 });
    const row = await prisma.radarNabidka.findFirstOrThrow({ where: { externi_id: '1001' } });
    expect(row).toMatchObject({ zdroj: 'AUKRO', stav: 'AKTIVNI', stav_kod: 'NEFUNKCNI', cena_czk: 300, postovne: 89, poplatek_kupujici: 20, celkem_czk: 409 });

    net.pages = { hodinky: [[item(1001, { price: { amount: 450 } })]], starozitne: [[]] };
    const b = await aukroSweep();
    expect(b).toMatchObject({ found: 1, fresh: 0, missing: 1 });
    expect((await prisma.radarNabidka.findFirstOrThrow({ where: { externi_id: '1001' } })).cena).toBe(450);
    const gone = await prisma.radarNabidka.findFirstOrThrow({ where: { externi_id: '1002' } });
    expect(gone.kontrola_po!.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('výsledky: prodáno → konečná cena; neprodáno; smazaná nabídka → ZMIZELO; běžící → čeká dál', async () => {
    const { aukroSweep, aukroResults } = await import('@/lib/radar/collector');
    const past = new Date(Date.now() - 3600_000).toISOString();
    net.pages = { hodinky: [[item(2001, { endingTime: past }), item(2002, { endingTime: past }), item(2003, { endingTime: past }), item(2004, { endingTime: past })]], starozitne: [[]] };
    await aukroSweep();
    net.details = {
      '2001': { ...soldDetail, price: { amount: 1250, currency: 'CZK' }, descriptionStripped: 'Prim Spartak, nejde, kompletní' },
      '2002': { ...soldDetail, soldQuantity: 0 },
      '2004': { ...soldDetail, state: 'ACTIVE', endingTime: new Date(Date.now() + 2 * 86400_000).toISOString() },
    };
    const r = await aukroResults();
    expect(r).toEqual({ req: 4, closed: 3 });
    const get = (id: string) => prisma.radarNabidka.findFirstOrThrow({ where: { externi_id: id } });
    expect(await get('2001')).toMatchObject({ stav: 'PRODANO', konecna_cena: 1250, konecna_cena_czk: 1250, prodano_ks: 1, popis: 'Prim Spartak, nejde, kompletní', stav_kod: 'NEFUNKCNI' });
    expect(await get('2002')).toMatchObject({ stav: 'NEPRODANO', konecna_cena: null });
    expect(await get('2003')).toMatchObject({ stav: 'ZMIZELO' });
    const running = await get('2004');
    expect(running.stav).toBe('AKTIVNI');
    expect(running.kontrola_po!.getTime()).toBeGreaterThan(Date.now() + 86400_000);
  });

  it('Aukro nedostupné: zapíše se chyba, eBay doběhne, Hub nic nevyhodí', async () => {
    const { radarTick, radarStatus } = await import('@/lib/radar/collector');
    net.down = true;
    net.ebayItems = ebay.items;
    const t = await radarTick({ force: true });
    expect(t.busy).toBe(false);
    expect(t.busy === false && t.log.join(' ')).toMatch(/Aukro nedostupné: Aukro vrátilo chybu 503/);
    const s = await radarStatus();
    const aukro = s.zdroje.find(z => z.zdroj === 'AUKRO')!;
    const eb = s.zdroje.find(z => z.zdroj === 'EBAY')!;
    expect(aukro).toMatchObject({ dostupne: false, chyba: 'Aukro vrátilo chybu 503' });
    expect(eb.dostupne).toBe(true);
    expect(await prisma.radarNabidka.count({ where: { zdroj: 'EBAY' } })).toBeGreaterThan(5);
  });

  it('eBay: kus, který ve výpisu chybí, je ZMIZELO — nikdy se nepočítá jako prodej', async () => {
    const { ebaySweep, radarConfig } = await import('@/lib/radar/collector');
    net.ebayItems = ebay.items;
    await ebaySweep(await radarConfig());
    const before = await prisma.radarNabidka.count({ where: { zdroj: 'EBAY', stav: 'AKTIVNI' } });
    net.ebayItems = ebay.items.slice(0, 5);
    const r = await ebaySweep({ limitCzk: 3000, brands: ['seiko'] });
    expect(r.gone).toBeGreaterThan(0);
    expect(await prisma.radarNabidka.count({ where: { zdroj: 'EBAY', stav: 'PRODANO' } })).toBe(0);
    expect(await prisma.radarNabidka.count({ where: { zdroj: 'EBAY', stav: 'AKTIVNI' } })).toBeLessThan(before);
  });
});
