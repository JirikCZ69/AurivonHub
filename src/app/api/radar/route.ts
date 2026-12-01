import { NextResponse } from 'next/server';
import { fold } from '@/lib/radar/normalize';
import { radarBusy, radarStatus, radarTick, setRadarConfig } from '@/lib/radar/collector';
import { RADAR_REZERVA_KEY, radarValuate } from '@/lib/radar/valuate';
import { setSetting } from '@/lib/settings';

export const dynamic = 'force-dynamic';

/** Watch Radar: stav sběru (zdroje, počty nabídek a prodejů). Jen z DB, bez volání Aukra / eBay. */
export async function GET() {
  try {
    return NextResponse.json(await radarStatus(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Radar]', err);
    return NextResponse.json({ error: 'Stav radaru se nepodařilo načíst' }, { status: 500 });
  }
}

const g = globalThis as unknown as { __aurivonRadarRevalue?: boolean };

/** Po změně limitu / rezervy přepočítá ocenění hned (lokální výpočet, pár sekund). Při běžícím sběru ho udělá konec tiku. */
function revalue(limitCzk: number) {
  if (radarBusy() || g.__aurivonRadarRevalue) return;
  g.__aurivonRadarRevalue = true;
  radarValuate(limitCzk)
    .catch(err => console.error('[Radar] Přepočet po změně nastavení:', err))
    .finally(() => { g.__aurivonRadarRevalue = false; });
}

const intIn = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null);

/**
 * POST { action: 'run' } — spustí sběr hned (na pozadí; průchod zdroji, i když ještě není „na řadě").
 * POST { action: 'config', limitCzk?, brands?, rezervaPct? } — nastavení radaru z UI.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (body?.action === 'config') {
    const limitCzk = body.limitCzk === undefined ? undefined : intIn(body.limitCzk, 100, 500_000);
    const rezervaPct = body.rezervaPct === undefined ? undefined : intIn(body.rezervaPct, 0, 60);
    let brands: string[] | undefined;
    if (body.brands !== undefined) {
      const raw: unknown[] = Array.isArray(body.brands) ? body.brands : [];
      const clean = [...new Set(raw.filter((b): b is string => typeof b === 'string').map(b => fold(b).trim().replace(/\s+/g, ' ')))];
      if (!Array.isArray(body.brands) || raw.length > 20 || clean.length === 0 || clean.some(b => !/^[a-z0-9 -]{2,30}$/.test(b))) {
        return NextResponse.json({ error: 'Značky: 1–20 názvů, jen písmena, čísla, mezera a pomlčka (2–30 znaků).' }, { status: 400 });
      }
      brands = clean;
    }
    if (limitCzk === null) return NextResponse.json({ error: 'Limit musí být celé číslo 100–500 000 Kč.' }, { status: 400 });
    if (rezervaPct === null) return NextResponse.json({ error: 'Rezerva musí být celé číslo 0–60 %.' }, { status: 400 });
    if (limitCzk === undefined && brands === undefined && rezervaPct === undefined) return NextResponse.json({ error: 'Nic ke změně' }, { status: 400 });
    try {
      await setRadarConfig({ limitCzk, brands });
      if (rezervaPct !== undefined) await setSetting(RADAR_REZERVA_KEY, String(rezervaPct));
      const status = await radarStatus();
      if (limitCzk !== undefined || rezervaPct !== undefined) revalue(status.config.limitCzk);
      return NextResponse.json(status);
    } catch (err) {
      console.error('[Radar] nastavení:', err);
      return NextResponse.json({ error: 'Nastavení se nepodařilo uložit' }, { status: 500 });
    }
  }
  if (body?.action !== 'run') return NextResponse.json({ error: 'Neznámá akce' }, { status: 400 });
  if (radarBusy()) return NextResponse.json({ started: false, busy: true });
  radarTick({ force: true }).then(r => {
    if (!r.busy) console.log(`[Radar] Ruční běh: ${r.log.join(' | ') || 'nic k práci'}`);
  }).catch(err => console.error('[Radar] Ruční běh:', err));
  return NextResponse.json({ started: true, busy: true });
}
