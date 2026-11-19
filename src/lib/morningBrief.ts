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
import { normalizeOrderState } from '@/lib/orderStates';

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

type Money = { nakupni_cena: number | null; naklady_ostatni: number | null; dily: { cena_kus_zapoctena: number | null; mnozstvi: number }[] };
const partsCost = (z: Money) => z.dily.reduce((s, d) => s + (d.cena_kus_zapoctena ?? 0) * d.mnozstvi, 0);
const totalCost = (z: Money) => (z.nakupni_cena ?? 0) + partsCost(z) + (z.naklady_ostatni ?? 0);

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
    const open = !['Hotovo', 'Na prodej', 'Prodano'].includes(st);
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
      if (!photo) items.push({ key: `WP${z.id}`, tone: 'action', group: 'Prodej', title: `Na webu chybí fotka · ${titleOf(z)}`, detail: 'Nahrajte ji v zakázce → Finance → e-shop.', href: `/orders/${z.id}`, hrefLabel: 'Zakázka' });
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
  const missing = orders.filter(o => o.chybejici_dily?.trim() && !['Hotovo', 'Na prodej', 'Prodano'].includes(normalizeOrderState(o.stav) ?? '')).length;
  if (low || missing) {
    items.push({ key: `DIL${low}-${missing}`, tone: 'action', group: 'Dílna', title: `Dokoupit: ${[low && `${low}× díl pod limitem`, missing && `${missing}× chybí díl pro zakázku`].filter(Boolean).join(', ')}`, href: '/dashboard', hrefLabel: 'Dashboard' });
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
    const rate = z.prodano_mena === 'EUR' ? z.prodano_kurz : 1;
    if (z.prodano_mena === 'EUR' && !rate) missingF.push('kurz ČNB');
    const revenue = z.prodano_za != null && rate ? (z.prodano_za - (z.poplatky ?? 0)) * rate : null;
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
  const repairs = orders.filter(z => z.typ_zakazky !== 'Flip' && ['Hotovo', 'Prodano'].includes(normalizeOrderState(z.stav) ?? '') && z.dokonceno_kdy && z.dokonceno_kdy >= since90);
  const repairs90 = { count: repairs.length, revenueCzk: repairs.reduce((a, z) => a + (z.cena_odhad ?? z.cena_prace ?? 0), 0) };

  return { generatedAt: now.toISOString(), items: visible, snoozed: items.length - visible.length, forSale, sold, totals, repairs90 };
}
