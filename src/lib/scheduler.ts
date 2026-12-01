/**
 * Plánovač na pozadí (běží v procesu Next.js serveru, startuje z instrumentation.ts).
 *  - každou minutu: publikace podkladů ve stavu SCHEDULED, jejichž čas nastal,
 *  - každou minutu: statistiky publikovaných příspěvků po 24 h / 3 dnech / 7 dnech (insights.ts),
 *  - jednou za 24 h: kontrola / obnova Instagram tokenu (PRD §6.4).
 * Dílna na plánovači nikdy nezávisí — chyby se jen zalogují a zapíší k podkladu.
 */
import prisma from '@/lib/prisma';
import { getInstagramStatus, publishAsset } from '@/lib/instagram';
import { checkAndRefreshToken } from '@/lib/metaTokenDaemon';
import { collectDueInsights } from '@/lib/insights';

const g = globalThis as unknown as { __aurivonScheduler?: { started: boolean; busy: boolean } };

async function publishDue() {
  const due = await prisma.marketingAsset.findMany({
    where: { stav: 'SCHEDULED', schvaleno_kdy: { lte: new Date() } },
    orderBy: { schvaleno_kdy: 'asc' },
    take: 1, // jeden příspěvek za tick: rozprostření + denní limit
  });
  if (due.length === 0) return;

  const ig = await getInstagramStatus();
  if (!ig.ready) {
    const msg = `Čeká na napojení Instagramu: ${ig.problems.join(' ')}`;
    await prisma.marketingAsset.updateMany({
      where: { stav: 'SCHEDULED', schvaleno_kdy: { lte: new Date() }, NOT: { chyba_zprava: msg } },
      data: { chyba_zprava: msg },
    });
    return;
  }
  if (ig.publishedToday >= ig.dailyLimit) return; // počká na další den

  for (const asset of due) {
    try {
      await publishAsset(asset.id);
      console.log(`[SCHEDULER] Publikováno #${asset.id}`);
    } catch (err) {
      console.warn(`[SCHEDULER] Publikace #${asset.id} selhala:`, err instanceof Error ? err.message : err);
    }
  }
}

export function startScheduler() {
  const state = (g.__aurivonScheduler ??= { started: false, busy: false });
  if (state.started) return;
  state.started = true;

  const tick = async () => {
    if (state.busy) return;
    state.busy = true;
    try {
      await publishDue();
    } catch (err) {
      console.error('[SCHEDULER] Chyba:', err);
    }
    try {
      await collectDueInsights();
    } catch (err) {
      console.error('[SCHEDULER] Statistiky:', err);
    } finally {
      state.busy = false;
    }
  };

  const tokenCheck = () => checkAndRefreshToken().catch(err => console.error('[SCHEDULER] Token check:', err));

  setTimeout(tick, 15_000).unref?.();
  setInterval(tick, 60_000).unref?.();
  setTimeout(tokenCheck, 30_000).unref?.();
  setInterval(tokenCheck, 24 * 3600_000).unref?.();
  // Štítek „nové" na webu platí 7 dní od vystavení — katalog se přepočítá každou hodinu
  // (soubory se přepíšou jen při skutečné změně).
  const webCatalog = () => import('@/lib/eshopSync').then(m => m.syncToWeb()).catch(err => console.error('[SCHEDULER] Katalog webu:', err));
  setTimeout(webCatalog, 60_000).unref?.();
  setInterval(webCatalog, 3600_000).unref?.();
  // Profit AI → Trh: ceny sledovaných modelů z eBay.de; obnoví se jen to, co je starší ~20 h (≈ 1× denně).
  const marketWatch = () => import('@/lib/marketWatch').then(m => m.refreshWatch()).then(r => {
    if (r.refreshed || r.errors.length) console.log(`[SCHEDULER] Trh: obnoveno ${r.refreshed}${r.errors.length ? `, chyby: ${r.errors.join('; ')}` : ''}`);
  }).catch(err => console.error('[SCHEDULER] Trh:', err));
  setTimeout(marketWatch, 120_000).unref?.();
  setInterval(marketWatch, 3600_000).unref?.();
  // Watch Radar: sběr z Aukra a eBay (průchod á 6 h, výsledky skončených aukcí a detaily kandidátů každý tik).
  // Výpadek zdroje se jen zapíše do RadarBeh („Aukro nedostupné"), Hub běží dál.
  const radar = () => import('@/lib/radar/collector').then(m => m.radarTick()).then(r => {
    if (!r.busy && r.log.length) console.log(`[SCHEDULER] Radar: ${r.log.join(' | ')}`);
  }).catch(err => console.error('[SCHEDULER] Radar:', err));
  setTimeout(radar, 180_000).unref?.();
  setInterval(radar, 10 * 60_000).unref?.();
  // Texty pro zákazníka: dožene zastaralé (přejmenovaný zákazník, výpadek Gemini) — max. 3 za čtvrthodinu.
  const customerTexts = () => import('@/lib/customerTexts').then(m => m.polishStale(3)).then(n => {
    if (n) console.log(`[SCHEDULER] Texty pro zákazníka: přepsáno ${n}`);
  }).catch(err => console.error('[SCHEDULER] Texty pro zákazníka:', err));
  setTimeout(customerTexts, 90_000).unref?.();
  setInterval(customerTexts, 15 * 60_000).unref?.();
  console.log('[SCHEDULER] Plánovač publikací a tokenů spuštěn.');
}
