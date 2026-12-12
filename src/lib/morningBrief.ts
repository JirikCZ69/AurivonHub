/**
 * Ranní přehled (Profit AI): co je dnes potřeba udělat, co leží na prodej a kolik flipy skutečně vydělaly.
 *
 * Zásady (z kritického rozboru):
 *  - jen věci, se kterými jde něco udělat, každá s odkazem; po vyřešení zmizí sama, jinak jde odložit do zítra,
 *  - žádné odhady: chybí-li nákupní / prodejní cena, je to „díra v datech" a do součtů se nepočítá,
 *  - čte se jen z vlastní DB (žádná síť kromě kurzu ČNB, který je v cache).
 */
import fs from 'fs';
import path from 'path';
import prisma from '@/lib/prisma';
import { getOrderAlerts } from '@/lib/orderAlerts';
import { getPublishAlerts } from '@/lib/publishAlerts';
import { getSetting, setSetting } from '@/lib/settings';
import { CLOSED_STATES, normalizeOrderState } from '@/lib/orderStates';
import { saleIncomeCzk, servicePrice, totalCost } from '@/lib/orderFinance';
import { modelLabel } from '@/lib/radar/model';
import { CANDIDATE_STAV } from '@/lib/radar/normalize';

export type BriefTone = 'urgent' | 'action' | 'info';
export type BriefItem = { key: string; tone: BriefTone; group: string; title: string; detail?: string; href?: string; hrefLabel?: string; links?: { href: string; label: string }[] };

export type ForSaleRow = {
  id: number; title: string; days: number | null; since: string | null; askCzk: number | null;
  channels: { web: boolean; webPhoto: boolean; ebay: boolean; aukro: boolean };
  costCzk: number | null; costKnown: boolean;
};

export type SoldRow = {
  id: number; title: string; soldAt: string | null; kanal: string | null; days: number | null;
  revenueCzk: number | null; costCzk: number | null; marginCzk: number | null; marginPct: number | null; missing: string[];
};

export type Brief = {
  generatedAt: string;
  items: BriefItem[];
  snoozed: number;
  forSale: ForSaleRow[];
  sold: SoldRow[];
  totals: { count: number; revenueCzk: number; costCzk: number; marginCzk: number; avgMarginCzk: number | null; avgDays: number | null; incomplete: number };
  repairs90: { count: number; revenueCzk: number };
  roadmap: RoadStage[];
};

/** Jedna etapa cesty k úspěchu: cíl, proč na něm záleží, kde jste teď (z dat) a konkrétní další kroky. */
export type RoadStage = {
  key: string; title: string; goal: string; why: string;
  done: boolean; progress: number; metric: string;
  steps: { text: string; href?: string }[];
};

const SNOOZE_KEY = 'brief_odlozeno';
const DAY = 86400_000;
const days = (from: Date | null | undefined, to = new Date()) => (from ? Math.max(0, Math.floor((to.getTime() - from.getTime()) / DAY)) : null);
const titleOf = (z: { id: number; znacka: string | null; model: string | null }) => `#${z.id} ${[z.znacka, z.model].filter(Boolean).join(' ')}`;
const czk = (n: number) => `${Math.round(n).toLocaleString('cs-CZ')} Kč`;
const WEB_IMG_DIR = path.join(process.cwd(), '..', 'AurivonWeb', 'assets', 'img', 'watches');

// ── Odložení položek (sdílené mezi zařízeními, v Nastavení) ───────────────────────────────────

async function readSnoozes(): Promise<Record<string, number>> {
  let map: Record<string, number> = {};
  try { map = JSON.parse(await getSetting(SNOOZE_KEY, '{}')); } catch { map = {}; }
  const now = Date.now();
  const live = Object.fromEntries(Object.entries(map).filter(([, until]) => Number(until) > now));
  if (Object.keys(live).length !== Object.keys(map).length) await setSetting(SNOOZE_KEY, JSON.stringify(live));
  return live;
}

/** Odloží položku do zítřejšího rána (6:00). */
export async function snoozeItem(key: string) {
  const map = await readSnoozes();
  const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(6, 0, 0, 0);
  map[key.slice(0, 80)] = t.getTime();
  await setSetting(SNOOZE_KEY, JSON.stringify(map));
}

// ── Peníze zakázky (jen skutečně zapsaná čísla) ──────────────────────────────────────────────

/** Zakázka, která už na ponku neleží (hotová, předaná, vystavená, prodaná). */
const offBench = (stav: string) => { const s = normalizeOrderState(stav); return s !== null && (CLOSED_STATES.includes(s) || s === 'Na prodej'); };

export async function buildBrief(): Promise<Brief> {
  const now = new Date();
  const [orders, offers, orderAlerts, publishAlerts, scheduled, lowStock, snoozes] = await Promise.all([
    prisma.zakazka.findMany({ include: { dily: true } }),
    prisma.nabidka.findMany({ where: { stav: 'ODESLANO' }, include: { zakazka: { select: { id: true, znacka: true, model: true } } } }),
    getOrderAlerts().catch(() => []),
    getPublishAlerts().catch(() => []),
    prisma.marketingAsset.findMany({
      where: { stav: 'SCHEDULED', schvaleno_kdy: { gte: now, lte: new Date(now.getTime() + 2 * DAY) } },
      include: { zakazka: { select: { znacka: true, model: true } } }, orderBy: { schvaleno_kdy: 'asc' },
    }),
    prisma.dil.findMany({ select: { skladem: true, min_limit: true } }),
    readSnoozes(),
  ]);

  const items: BriefItem[] = [];
  const noPurchase: { id: number; hint: string }[] = [];

  // 1) Rozhodnutí zákazníků, stažení prodaných inzerátů, chyby eBay (stejné jako lišta nahoře).
  for (const a of orderAlerts) {
    items.push({ key: a.key, tone: a.kind === 'OFFER_OK' ? 'action' : 'urgent', group: a.kind.startsWith('OFFER') ? 'Zákazníci' : 'Inzeráty', title: a.title, detail: a.detail, href: a.href, hrefLabel: a.hrefLabel });
  }
  // 2) Nabídky bez odpovědi > 5 dní.
  for (const o of offers) {
    const d = days(o.odeslano_kdy);
    if (d !== null && d >= 5) {
      items.push({ key: `NO${o.id}`, tone: 'action', group: 'Zákazníci', title: `Zákazník ${d} dní neodpověděl na nabídku · ${titleOf(o.zakazka)}`, detail: 'Připomeňte se mu (zpráva nebo telefon).', href: `/orders/${o.zakazka_id}`, hrefLabel: 'Zakázka' });
    }
  }
  // 3) Instagram: selhání + co jde ven dnes / zítra.
  for (const a of publishAlerts) items.push({ key: `IG${a.key}`, tone: 'urgent', group: 'Instagram', title: a.title, detail: a.detail, href: '/media', hrefLabel: 'Média' });
  for (const s of scheduled) {
    const when = s.schvaleno_kdy!.toLocaleString('cs-CZ', { weekday: 'long', hour: '2-digit', minute: '2-digit' });
    items.push({ key: `IGS${s.id}`, tone: 'info', group: 'Instagram', title: `${s.typ === 'REEL' ? 'Reel' : 'Carousel'} vyjde ${when} · ${[s.zakazka?.znacka, s.zakazka?.model].filter(Boolean).join(' ')}`, href: '/media', hrefLabel: 'Média' });
  }

  // 4) Zakázky na ponku a prodej.
  for (const z of orders) {
    const st = normalizeOrderState(z.stav) ?? z.stav;
    const flip = z.typ_zakazky === 'Flip';
    const open = !offBench(z.stav);
    if (!flip && open && z.deadline && z.deadline < now) {
      items.push({ key: `DL${z.id}`, tone: 'urgent', group: 'Dílna', title: `Po termínu ${days(z.deadline)} dní · ${titleOf(z)}`, detail: `Stav: ${st}. Domluvte se se zákazníkem na novém termínu.`, href: `/orders/${z.id}`, hrefLabel: 'Zakázka' });
    }
    if (open && (st === 'Přijato' || st === 'Diagnostika')) {
      const d = days(z.prijato_kdy);
      if (d !== null && d >= 14) items.push({ key: `ST${z.id}-${st}`, tone: 'action', group: 'Dílna', title: `${d} dní ve stavu ${st} · ${titleOf(z)}`, detail: flip ? 'Pustit se do něj, nebo ho přeskočit?' : 'Zákazník čeká — dejte mu vědět, kdy na hodinky dojde.', href: `/orders/${z.id}`, hrefLabel: 'Zakázka' });
    }
    if (flip && st === 'Hotovo') {
      items.push({ key: `RS${z.id}`, tone: 'action', group: 'Prodej', title: `Hotové, ale ne na prodej · ${titleOf(z)}`, detail: 'Přepnutím na „Na prodej" se objeví na webu a můžete je vystavit na eBay / Aukro.', href: `/orders/${z.id}`, hrefLabel: 'Zakázka' });
    }
    if (st === 'Na prodej') {
      const photo = fs.existsSync(path.join(WEB_IMG_DIR, `watch_${z.id}.jpg`));
      if (!photo) items.push({ key: `WP${z.id}`, tone: 'action', group: 'Prodej', title: `Na webu chybí fotka · ${titleOf(z)}`, detail: 'Nahrajte fotku v zakázce → Dílna → Fotky (na web jde titulní).', href: `/orders/${z.id}`, hrefLabel: 'Zakázka' });
      const onEbay = z.ebay_stav === 'PUBLISHED' && !!z.ebayItemId;
      const onAukro = z.aukro_vystaveno && !z.aukro_stazeno_kdy;
      if (!onEbay && !onAukro) items.push({ key: `CH${z.id}`, tone: 'info', group: 'Prodej', title: `Jen na webu · ${titleOf(z)}`, detail: 'Není na eBay ani na Aukru — vystavte je, pokud se mají prodat rychleji.', href: `/orders/${z.id}`, hrefLabel: 'Zakázka' });
    }
    // 5) Díry v datech (bez nich jsou výsledky nepravdivé).
    if (flip && z.nakupni_cena == null) {
      noPurchase.push({ id: z.id, hint: (z.naklady_ostatni ?? 0) > 0 ? `#${z.id} má v „Ostatních nákladech" ${czk(z.naklady_ostatni!)} — pokud je to nákup, přesuňte ho.` : '' });
    }
    if (st === 'Prodano' && z.prodano_za == null) {
      items.push({ key: `HP${z.id}`, tone: 'action', group: 'Data', title: `Potvrďte cenu a kanál prodeje · ${titleOf(z)}`, detail: z.cena_odhad ? `Inzerovaná cena byla ${czk(z.cena_odhad)}.` : undefined, href: `/orders/${z.id}?tab=market`, hrefLabel: 'Finance' });
    }
    if (st === 'Prodano' && z.prodano_mena === 'EUR' && !z.prodano_kurz) {
      items.push({ key: `HK${z.id}`, tone: 'info', group: 'Data', title: `Chybí kurz ČNB k prodeji · ${titleOf(z)}`, detail: 'Uložte zakázku znovu, až bude ČNB dostupná.', href: `/orders/${z.id}?tab=market`, hrefLabel: 'Finance' });
    }
  }

  // Chybějící nákupní ceny jako jedna položka (jinak by zahltily seznam).
  if (noPurchase.length) {
    items.push({
      key: `HN${noPurchase.map(n => n.id).join('-')}`, tone: 'info', group: 'Data',
      title: `Chybí nákupní cena u ${noPurchase.length} ${noPurchase.length === 1 ? 'flipu' : 'flipů'}`,
      detail: ['Bez ní nejde spočítat zisk.', ...noPurchase.map(n => n.hint).filter(Boolean)].join(' '),
      links: noPurchase.map(n => ({ href: `/orders/${n.id}?tab=market`, label: `#${n.id}` })),
    });
  }

  // 6) Díly — jen souhrn s odkazem (detail je na dashboardu).
  const low = lowStock.filter(p => p.skladem <= p.min_limit).length;
  const missing = orders.filter(o => o.chybejici_dily?.trim() && !offBench(o.stav)).length;
  if (low || missing) {
    items.push({ key: `DIL${low}-${missing}`, tone: 'action', group: 'Dílna', title: `Dokoupit: ${[low && `${low}× díl pod limitem`, missing && `${missing}× chybí díl pro zakázku`].filter(Boolean).join(', ')}`, href: '/dashboard', hrefLabel: 'Dashboard' });
  }

  // 7) Watch Radar — výhodné kusy k nákupu (kandidáti = nefunkční + stav neuveden; jen souhrn v Hubu, nikam se neposílá).
  const deals = await prisma.radarNabidka.findMany({
    where: { stav: 'AKTIVNI', stav_kod: { in: [...CANDIDATE_STAV] }, verdikt: 'VYHODNE', zakazka_id: null },
    orderBy: [{ zisk_nizky: { sort: 'desc', nulls: 'last' } }, { max_prihoz: { sort: 'desc', nulls: 'last' } }],
    select: { id: true, model_znacka: true, model_rada: true, model_kalibr: true, format: true, konec: true, zisk_nizky: true, max_prihoz: true },
    take: 100,
  }).catch(() => []);
  if (deals.length) {
    const best = deals[0];
    const n = deals.length;
    const soon = deals.filter(d => d.format !== 'KUP_TED' && d.konec && d.konec > now && d.konec.getTime() - now.getTime() < DAY).length;
    const gain = best.zisk_nizky != null ? `zisk od ${czk(best.zisk_nizky)}` : best.max_prihoz != null ? `přihoď max. ${czk(best.max_prihoz)}` : '';
    items.push({
      // Klíč podle sady kusů: odložení platí, dokud nepřibude nebo nezmizí nějaký kus.
      key: `RAD${n}-${hashIds(deals.map(d => d.id))}`, tone: 'action', group: 'Radar',
      title: `Radar: ${n} ${n === 1 ? 'výhodný kus' : n < 5 ? 'výhodné kusy' : 'výhodných kusů'} k nákupu a opravě`,
      detail: [`Nejlepší: ${best.model_znacka ? modelLabel({ znacka: best.model_znacka, rada: best.model_rada, kalibr: best.model_kalibr }) : 'neznámý model'}${gain ? ` — ${gain}` : ''}.`,
        soon ? `${soon} ${soon === 1 ? 'aukce končí' : 'aukcí končí'} do 24 h.` : '', 'Úplnost ověř na fotkách.'].filter(Boolean).join(' '),
      href: '/radar', hrefLabel: 'Radar',
    });
  }

  const order: Record<BriefTone, number> = { urgent: 0, action: 1, info: 2 };
  const visible = items.filter(i => !snoozes[i.key]).sort((a, b) => order[a.tone] - order[b.tone]);

  // ── Na prodej: jak dlouho a kolik v tom leží peněz ──────────────────────────
  const forSale: ForSaleRow[] = orders.filter(z => normalizeOrderState(z.stav) === 'Na prodej').map(z => {
    const starts = [z.eshop_publikovano_kdy, z.listedAt, z.aukro_vystaveno_kdy].filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime());
    return {
      id: z.id, title: titleOf(z), since: starts[0]?.toISOString() ?? null, days: days(starts[0]),
      askCzk: z.cena_odhad ?? null,
      channels: {
        web: true, webPhoto: fs.existsSync(path.join(WEB_IMG_DIR, `watch_${z.id}.jpg`)),
        ebay: z.ebay_stav === 'PUBLISHED' && !!z.ebayItemId, aukro: z.aukro_vystaveno && !z.aukro_stazeno_kdy,
      },
      costCzk: totalCost(z) || null, costKnown: z.typ_zakazky !== 'Flip' || z.nakupni_cena != null,
    };
  }).sort((a, b) => (b.days ?? -1) - (a.days ?? -1));

  // ── Výsledky: prodané kusy, marže jen z úplných čísel ──────────────────────
  const sold: SoldRow[] = orders.filter(z => normalizeOrderState(z.stav) === 'Prodano').map(z => {
    const missingF: string[] = [];
    if (z.prodano_za == null) missingF.push('cena prodeje');
    if (z.typ_zakazky === 'Flip' && z.nakupni_cena == null) missingF.push('nákupní cena');
    if (z.prodano_mena === 'EUR' && !z.prodano_kurz) missingF.push('kurz ČNB');
    const revenue = saleIncomeCzk(z);
    const cost = totalCost(z);
    const complete = !missingF.length && revenue !== null;
    return {
      id: z.id, title: titleOf(z), soldAt: z.prodano_kdy?.toISOString() ?? null, kanal: z.prodano_kanal,
      days: z.prodano_kdy ? days(z.prijato_kdy, z.prodano_kdy) : null,
      revenueCzk: revenue, costCzk: cost, marginCzk: complete ? revenue! - cost : null,
      marginPct: complete && revenue! > 0 ? ((revenue! - cost) / revenue!) * 100 : null, missing: missingF,
    };
  }).sort((a, b) => (b.soldAt ?? '').localeCompare(a.soldAt ?? ''));

  const done = sold.filter(s => s.marginCzk !== null);
  const sum = (f: (s: SoldRow) => number) => done.reduce((acc, s) => acc + f(s), 0);
  const withDays = done.filter(s => s.days !== null);
  const totals = {
    count: done.length, revenueCzk: sum(s => s.revenueCzk!), costCzk: sum(s => s.costCzk!), marginCzk: sum(s => s.marginCzk!),
    avgMarginCzk: done.length ? sum(s => s.marginCzk!) / done.length : null,
    avgDays: withDays.length ? withDays.reduce((a, s) => a + s.days!, 0) / withDays.length : null,
    incomplete: sold.length - done.length,
  };

  // Servis za 90 dní — jedno číslo (malé počty, žádné měsíční grafy).
  const since90 = new Date(now.getTime() - 90 * DAY);
  const repairs = orders.filter(z => z.typ_zakazky !== 'Flip' && offBench(z.stav) && z.dokonceno_kdy && z.dokonceno_kdy >= since90);
  const repairs90 = { count: repairs.length, revenueCzk: repairs.reduce((a, z) => a + servicePrice(z), 0) };

  const roadmap = await buildRoadmap({ orders, forSale, sold, totals, noPurchase: noPurchase.map(n => n.id) });
  return { generatedAt: now.toISOString(), items: visible, snoozed: items.length - visible.length, forSale, sold, totals, repairs90, roadmap };
}

// ── Cesta k úspěchu ──────────────────────────────────────────────────────
// Etapy jdou po sobě: dokud neplatí jedna, další nemá smysl tlačit (bez čísel nejde řídit cenu, bez obratu růst).
// Cíle jsou pevné prahy (ne data) — měřené hodnoty jsou vždy skutečné z DB.

const GOAL = { soldForProof: 5, marginPct: 30, finished30: 4, posts14: 3, stale: 60, bigSales: 10, bigMargin: 2500, bigDays: 30 };

async function buildRoadmap(d: {
  orders: { id: number; typ_zakazky: string; stav: string; znacka: string; model: string | null }[];
  forSale: ForSaleRow[]; sold: SoldRow[]; totals: Brief['totals']; noPurchase: number[];
}): Promise<RoadStage[]> {
  const now = Date.now();
  const [finishedEv, posts14, assume, watch] = await Promise.all([
    prisma.orderEvent.findMany({ where: { typ: 'STAV_ZMENA', do_stavu: 'Hotovo', vytvoreno: { gte: new Date(now - 30 * DAY) } }, select: { zakazka_id: true } }),
    prisma.marketingAsset.count({ where: { stav: 'PUBLISHED', publikovano_kdy: { gte: new Date(now - 14 * DAY) } } }),
    import('@/lib/marketWatch').then(m => m.getAssumptions()).catch(() => ({ cilZisk: 1000 })),
    import('@/lib/marketWatch').then(async m => {
      const { latestSnapshot } = await import('@/lib/marketPrices');
      const list = await m.getWatchlist();
      return Promise.all(list.map(async q => ({ q, s: await latestSnapshot(q) })));
    }).catch(() => [] as { q: string; s: null }[]),
  ]);
  const { titleMatches } = await import('@/lib/marketPrices');
  const stages: RoadStage[] = [];
  const flips = d.orders.filter(z => z.typ_zakazky === 'Flip');

  // 1) Znát svá čísla.
  const soldNoPrice = d.sold.filter(s => s.missing.includes('cena prodeje'));
  const holes = new Set([...d.noPurchase, ...soldNoPrice.map(s => s.id)]);
  const flipsTotal = Math.max(1, flips.length);
  stages.push({
    key: 'data', title: 'Znát svá čísla',
    goal: 'U každého flipu nákupní cena, u každého prodeje skutečná prodejní cena a kanál.',
    why: 'Bez nich nevíte, které hodinky vydělávají a které jen zabírají čas — každé další rozhodnutí by bylo naslepo.',
    done: holes.size === 0, progress: 1 - holes.size / flipsTotal,
    metric: holes.size === 0 ? `všech ${flips.length} flipů má čísla` : `${flips.length - holes.size} z ${flips.length} flipů má úplná čísla`,
    // Jeden krok na zakázku (co všechno u ní chybí).
    steps: [...holes].map(id => {
      const z = d.orders.find(o => o.id === id);
      const need = [d.noPurchase.includes(id) && 'nákupní cena', soldNoPrice.some(s => s.id === id) && 'za kolik a kde se prodalo'].filter(Boolean).join(' + ');
      return { text: `${z ? titleOf(z) : `#${id}`}: ${need}`, href: `/orders/${id}?tab=market` };
    }).slice(0, 6),
  });

  // 2) Nic neleží ladem.
  const hotovoFlips = flips.filter(z => normalizeOrderState(z.stav) === 'Hotovo');
  const oneChannel = d.forSale.filter(r => !r.channels.ebay && !r.channels.aukro);
  const noPhoto = d.forSale.filter(r => !r.channels.webPhoto);
  const stale = d.forSale.filter(r => (r.days ?? 0) >= GOAL.stale);
  const idleProblems = hotovoFlips.length + oneChannel.length + noPhoto.length + stale.length;
  const idleBase = Math.max(1, hotovoFlips.length + d.forSale.length * 3);
  const idleSteps: RoadStage['steps'] = [
    ...hotovoFlips.map(z => ({ text: `${titleOf(z)}: hotové → přepnout na Na prodej`, href: `/orders/${z.id}` })),
    ...noPhoto.map(r => ({ text: `${r.title}: nahrát fotku na web`, href: `/orders/${r.id}?tab=market` })),
    ...oneChannel.map(r => ({ text: `${r.title}: vystavit i na eBay.de / Aukro (teď jen web)`, href: `/orders/${r.id}?tab=market` })),
    ...stale.map(r => ({ text: `${r.title}: ${r.days} dní bez prodeje → upravit cenu nebo fotky`, href: `/orders/${r.id}?tab=market` })),
  ];
  // Kusy na prodej výrazně pod mediánem eBay.de (sledované modely) — možná zbytečně levně.
  for (const r of d.forSale) {
    const z = d.orders.find(o => o.id === r.id);
    const hit = z && watch.find(w => w.s?.median_eur != null && w.s.kurz_czk && w.s.pocet >= 5 && titleMatches(`${z.znacka} ${z.model ?? ''}`, w.q));
    if (hit?.s && r.askCzk != null) {
      const med = hit.s.median_eur! * hit.s.kurz_czk!;
      if (r.askCzk < med * 0.75) idleSteps.push({ text: `${r.title}: inzerováno ${czk(r.askCzk)}, na eBay.de je medián ${czk(med)} — zvažte vyšší cenu (aspoň na eBay)`, href: `/orders/${r.id}?tab=market` });
    }
  }
  stages.push({
    key: 'flow', title: 'Nic neleží ladem',
    goal: `Hotové flipy hned na prodej, každý kus na webu s fotkou i na eBay.de / Aukru, nic přes ${GOAL.stale} dní.`,
    why: 'Peníze v hodinkách na stole nevydělávají. Rychlý obrat = víc nákupů ze stejného kapitálu.',
    done: idleProblems === 0 && idleSteps.length === 0, progress: Math.max(0, 1 - idleProblems / idleBase),
    metric: d.forSale.length || hotovoFlips.length
      ? `${d.forSale.length} na prodej · ${hotovoFlips.length} hotových neprodávaných · ${oneChannel.length} jen na webu`
      : 'nic hotového neleží',
    steps: idleSteps.slice(0, 6),
  });

  // 3) Zisk na kus prokázaný čísly.
  const t = d.totals;
  const avgPct = t.revenueCzk > 0 ? (t.marginCzk / t.revenueCzk) * 100 : null;
  const proofOk = t.count >= GOAL.soldForProof && (t.avgMarginCzk ?? 0) >= assume.cilZisk && (avgPct ?? 0) >= GOAL.marginPct;
  stages.push({
    key: 'margin', title: 'Zisk na kus, ne jen obrat',
    goal: `${GOAL.soldForProof} prodejů s úplnými čísly, průměrně ≥ ${czk(assume.cilZisk)} a ≥ ${GOAL.marginPct} % na kus.`,
    why: 'Až budete mít ověřeno, kolik na kusu reálně zbyde, víte, za kolik smíte nakupovat — a co nekupovat vůbec.',
    done: proofOk, progress: Math.min(1, t.count / GOAL.soldForProof),
    metric: t.count ? `${t.count} úplných prodejů · průměr ${czk(t.avgMarginCzk ?? 0)}${avgPct != null ? ` (${Math.round(avgPct)} %)` : ''}` : 'zatím žádný prodej s úplnými čísly',
    steps: [
      { text: 'Nakupujte jen pod „max. nákup" z tabulky Trh (počítá s vašimi náklady a cílovým ziskem).' },
      { text: 'Před nákupem vložte inzerát do Nákupního poradce — ukáže varovné signály a strop ceny.' },
      ...(t.count && (avgPct ?? 0) < GOAL.marginPct ? [{ text: `Marže ${Math.round(avgPct ?? 0)} % je pod cílem — zdražte nebo kupujte levněji, ne víc kusů.` }] : []),
    ],
  });

  // 4) Stálý rytmus dílny a obsahu.
  const finished30 = new Set(finishedEv.map(e => e.zakazka_id)).size;
  const rhythmOk = finished30 >= GOAL.finished30 && posts14 >= GOAL.posts14;
  stages.push({
    key: 'rhythm', title: 'Stálý rytmus',
    goal: `≥ ${GOAL.finished30} hotové hodinky za 30 dní a ≥ ${GOAL.posts14} příspěvky na IG za 14 dní.`,
    why: 'Pravidelný výstup dělá z koníčku byznys: plynulý příjem, a každý servis je zároveň obsah, který přivádí zákazníky.',
    done: rhythmOk, progress: Math.min(1, (Math.min(1, finished30 / GOAL.finished30) + Math.min(1, posts14 / GOAL.posts14)) / 2),
    metric: `dokončeno za 30 dní: ${finished30} · příspěvky na IG za 14 dní: ${posts14}`,
    steps: [
      ...(finished30 < GOAL.finished30 ? [{ text: 'Mějte na ponku vždy 2–3 rozdělané kusy, ať čekání na díly nezastaví práci.', href: '/orders' }] : []),
      ...(posts14 < GOAL.posts14 ? [{ text: 'Natáčejte každý servis — Hub z něj sám nastříhá reel do IG Návrhů.', href: '/media' }] : []),
    ],
  });

  // 5) Další úroveň.
  const bigOk = t.count >= GOAL.bigSales && (t.avgMarginCzk ?? 0) >= GOAL.bigMargin && (t.avgDays ?? 999) <= GOAL.bigDays;
  stages.push({
    key: 'scale', title: 'Další úroveň',
    goal: `${GOAL.bigSales}+ prodejů, průměr ≥ ${czk(GOAL.bigMargin)} na kus, prodej do ${GOAL.bigDays} dní.`,
    why: 'S ověřenou marží a obratem se vyplatí dražší modely (víc zisku na stejnou práci) a servis pro cizí zákazníky jako stálý příjem.',
    done: bigOk, progress: Math.min(1, t.count / GOAL.bigSales),
    metric: `${t.count}/${GOAL.bigSales} prodejů${t.avgDays != null ? ` · průměrně ${Math.round(t.avgDays)} dní do prodeje` : ''}`,
    steps: [
      { text: 'Postupně přidávejte do Trhu dražší modely a kupujte ty s největším prostorem.' },
      { text: 'Vlastní doména pro web → sledování zakázek /track pro zákazníky veřejně.' },
    ],
  });

  return stages;
}

/** Krátký otisk sady id (FNV-1a) — klíč položky briefu má max. 80 znaků. */
function hashIds(ids: number[]) {
  let h = 0x811c9dc5;
  for (const ch of [...ids].sort((a, b) => a - b).join(',')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
