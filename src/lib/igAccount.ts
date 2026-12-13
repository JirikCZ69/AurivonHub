/**
 * Denní statistiky celého Instagram účtu (GET /{ig-user-id}/insights) pro graf na přehledu.
 *
 * Proč účet a ne součet příspěvků: graf dřív sčítal zhlédnutí příspěvků podle dne VYDÁNÍ, takže
 * týden bez nového postu ukázal samé nuly, i když staré posty dál sbíraly zhlédnutí.
 *  - views: Meta je dává jen jako total_value za okno → jeden dotaz na den,
 *  - reach: časová řada po dnech (jeden dotaz),
 *  - followers_count z profilu.
 * Den podle Mety končí v end_time (≈ půlnoc pacifického času); data se zpožďují až 48 h.
 * Výsledek se drží v Nastaveni (1 h); chyba Mety nikdy nesmaže poslední dobrá data.
 */
import { getInstagramConfig, graph } from '@/lib/instagram';
import { getSetting, setSetting } from '@/lib/settings';

const CACHE_KEY = 'ig_ucet_trend';
const TTL_MS = 60 * 60_000;
const RETRY_AFTER_ERROR_MS = 10 * 60_000;
const DAYS = 7;

export interface AccountDay { date: string; views: number | null; reach: number | null }
export interface AccountTrend {
  days: AccountDay[];          // nejstarší → nejnovější, `date` = YYYY-MM-DD (den, který Meta uzavřela)
  followers: number | null;
  fetchedAt: string | null;    // kdy se data naposledy podařilo stáhnout
  error?: string | null;
  errorAt?: string | null;
}

type Row = { name?: string; values?: { value?: unknown; end_time?: string }[]; total_value?: { value?: unknown } };
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Den, ke kterému patří hodnota s daným end_time (end_time je konec dne). */
export function dayOf(endTime: string): string {
  return new Date(Date.parse(endTime) - 86_400_000 + 12 * 3_600_000).toISOString().slice(0, 10);
}

function readCache(raw: string): AccountTrend | null {
  try {
    const v = JSON.parse(raw);
    return v && Array.isArray(v.days) ? (v as AccountTrend) : null;
  } catch { return null; }
}

async function fetchTrend(): Promise<Omit<AccountTrend, 'error' | 'errorAt'>> {
  const cfg = await getInstagramConfig();
  if (!cfg?.access_token || !cfg.account_id) throw new Error('Instagram není připojený.');
  const token = cfg.access_token, id = String(cfg.account_id);
  const until = Math.floor(Date.now() / 1000);

  // Řada dosahu dá i přesné hranice dnů, které Meta používá — podle nich pak okna pro views.
  const reachRes = await graph('GET', `${id}/insights`, { metric: 'reach', period: 'day', since: String(until - (DAYS + 2) * 86_400), until: String(until) }, token);
  const reachVals = ((reachRes.data as Row[] | undefined)?.find(r => r.name === 'reach')?.values ?? [])
    .filter(v => v.end_time && Date.parse(v.end_time) <= Date.now() + 60_000)
    .slice(-DAYS);
  if (!reachVals.length) throw new Error('Instagram nevrátil denní statistiky účtu.');

  const days: AccountDay[] = await Promise.all(reachVals.map(async v => {
    const end = Math.floor(Date.parse(v.end_time!) / 1000);
    let views: number | null = null;
    try {
      const r = await graph('GET', `${id}/insights`, { metric: 'views', period: 'day', metric_type: 'total_value', since: String(end - 86_400), until: String(end) }, token);
      views = num((r.data as Row[] | undefined)?.find(x => x.name === 'views')?.total_value?.value);
    } catch { /* jeden den bez views graf neshodí */ }
    return { date: dayOf(v.end_time!), views, reach: num(v.value) };
  }));

  const profile = await graph('GET', id, { fields: 'followers_count' }, token).catch(() => null);
  return { days, followers: num(profile?.followers_count), fetchedAt: new Date().toISOString() };
}

let refreshing: Promise<AccountTrend> | null = null;

/**
 * Trend účtu z cache; když je starší než hodina (nebo `force`), stáhne nový. Nikdy nevyhodí výjimku.
 * `background`: se starou cache ji vrátí hned a obnoví se na pozadí (přehled nečeká na Metu).
 */
export async function getAccountTrend(force = false, background = false): Promise<AccountTrend> {
  const cached = readCache(await getSetting(CACHE_KEY, ''));
  const now = Date.now();
  const fresh = cached?.fetchedAt && now - Date.parse(cached.fetchedAt) < TTL_MS;
  const recentError = cached?.errorAt && now - Date.parse(cached.errorAt) < RETRY_AFTER_ERROR_MS;
  if (cached && (fresh || recentError) && !force) return cached;
  refreshing ??= refresh(cached).finally(() => { refreshing = null; });
  if (background && cached?.days.length) { refreshing.catch(() => {}); return cached; }
  return refreshing;
}

async function refresh(cached: AccountTrend | null): Promise<AccountTrend> {
  try {
    const next: AccountTrend = { ...(await fetchTrend()), error: null, errorAt: null };
    await setSetting(CACHE_KEY, JSON.stringify(next)).catch(() => {});
    return next;
  } catch (err) {
    const out: AccountTrend = {
      days: cached?.days ?? [], followers: cached?.followers ?? null, fetchedAt: cached?.fetchedAt ?? null,
      error: err instanceof Error ? err.message : String(err), errorAt: new Date().toISOString(),
    };
    await setSetting(CACHE_KEY, JSON.stringify(out)).catch(() => {});
    return out;
  }
}
