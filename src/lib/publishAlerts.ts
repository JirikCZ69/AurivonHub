/**
 * Upozornění na problémy s publikací pro lištu nahoře v Hubu (PublishAlerts.tsx):
 *  - FAILED   — publikace na Instagram selhala (nebo ji přerušil restart Hubu) → tlačítko „Zkusit znovu",
 *  - OVERDUE  — naplánovaný příspěvek je 10+ min po čase a pořád neodešel (Instagram nepřipojen, denní limit…),
 *  - STUCK    — „Odesílá se" déle než 20 min,
 *  - BLOCKED  — v příštích 48 h je něco naplánované, ale Instagram není připravený (token, účet…).
 * Selhání střihu sem nepatří — to ukazuje karta návrhu.
 */
import prisma from '@/lib/prisma';
import { getInstagramStatus } from '@/lib/instagram';

export type PublishAlert = {
  key: string;                // stabilní klíč (skrytí v prohlížeči platí jen pro tuhle konkrétní chybu)
  kind: 'FAILED' | 'OVERDUE' | 'STUCK' | 'BLOCKED';
  assetId: number | null;
  title: string;
  detail: string;
  retry: boolean;             // smí se zkusit odeslat znovu hned
  interrupted?: boolean;      // přerušeno restartem — příspěvek už na IG být může, nejdřív zkontrolovat
};

const label = (a: { typ: string; zakazka?: { znacka: string | null; model: string | null } | null; id: number }) =>
  `${a.typ === 'REEL' ? 'Reel' : 'Carousel'} #${a.id}${a.zakazka ? ` (${[a.zakazka.znacka, a.zakazka.model].filter(Boolean).join(' ')})` : ''}`;
const hhmm = (d: Date) => d.toLocaleString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });

export async function getPublishAlerts(): Promise<PublishAlert[]> {
  const now = Date.now();
  const alerts: PublishAlert[] = [];
  const zakazka = { select: { znacka: true, model: true } };

  // 1) Selhané publikace (podle záznamu PUBLISH_FAILED za posledních 14 dní, podklad pořád FAILED)
  const events = await prisma.orderEvent.findMany({
    where: { typ: 'PUBLISH_FAILED', vytvoreno: { gte: new Date(now - 14 * 86400_000) } },
    orderBy: { id: 'desc' }, select: { id: true, payload: true, vytvoreno: true },
  });
  const lastFail = new Map<number, { id: number; at: Date; interrupted: boolean }>();
  for (const e of events) {
    try {
      const p = JSON.parse(e.payload || '{}');
      const id = Number(p.assetId);
      if (Number.isInteger(id) && !lastFail.has(id)) lastFail.set(id, { id: e.id, at: e.vytvoreno, interrupted: !!p.interrupted });
    } catch { /* poškozený záznam */ }
  }
  if (lastFail.size) {
    const failed = await prisma.marketingAsset.findMany({ where: { id: { in: [...lastFail.keys()] }, stav: 'FAILED' }, include: { zakazka } });
    for (const a of failed) {
      const f = lastFail.get(a.id)!;
      alerts.push({
        key: `F${a.id}-${f.id}`, kind: 'FAILED', assetId: a.id, retry: true, interrupted: f.interrupted,
        title: `${label(a)} se nepodařilo publikovat (${hhmm(f.at)})`,
        detail: a.chyba_zprava || 'Instagram odmítl příspěvek bez udání důvodu.',
      });
    }
  }

  // 2) Naplánované po čase, 3) zaseknuté odesílání
  const late = await prisma.marketingAsset.findMany({
    where: {
      OR: [
        { stav: 'SCHEDULED', schvaleno_kdy: { lte: new Date(now - 10 * 60_000) } },
        { stav: 'PUBLISHING', upraveno_kdy: { lte: new Date(now - 20 * 60_000) } },
      ],
    },
    include: { zakazka },
  });
  for (const a of late) {
    if (a.stav === 'SCHEDULED') {
      alerts.push({
        key: `O${a.id}-${a.schvaleno_kdy?.getTime()}`, kind: 'OVERDUE', assetId: a.id, retry: false,
        title: `${label(a)} měl jít ven ${a.schvaleno_kdy ? hhmm(a.schvaleno_kdy) : ''} a zatím neodešel`,
        detail: a.chyba_zprava || 'Plánovač ho odešle, jakmile to půjde (denní limit / Hub byl vypnutý).',
      });
    } else {
      alerts.push({
        key: `S${a.id}`, kind: 'STUCK', assetId: a.id, retry: false,
        title: `${label(a)} se odesílá už přes 20 minut`,
        detail: 'Instagram zpracovává video pomalu nebo se spojení přerušilo. Zkontrolujte profil na Instagramu.',
      });
    }
  }

  // 4) Instagram nepřipravený, a přitom je v příštích 48 h něco naplánované
  const soon = await prisma.marketingAsset.count({
    where: { stav: 'SCHEDULED', schvaleno_kdy: { gt: new Date(now - 10 * 60_000), lte: new Date(now + 48 * 3600_000) } },
  });
  if (soon) {
    const ig = await getInstagramStatus();
    if (!ig.ready) {
      alerts.push({
        key: `B-${ig.problems.join('|')}`, kind: 'BLOCKED', assetId: null, retry: false,
        title: `Instagram není připravený — ${soon === 1 ? 'naplánovaný příspěvek neodejde' : `${soon} naplánované příspěvky neodejdou`}`,
        detail: ig.problems.join(' ') || 'Zkontrolujte napojení v Nastavení.',
      });
    }
  }
  return alerts;
}
