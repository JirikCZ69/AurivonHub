/**
 * Nejlepší časy na příspěvky ze skutečných statistik účtu.
 *
 * Zdroj: dosah (reach) příspěvků na Instagramu — všech, i těch, co nešly přes Hub. Metrika „followers online“
 * by byla přesnější, ale Meta ji dává až od 100 sledujících (ověřeno na účtu: prázdná data), takže zatím ne.
 *
 * Jak se počítá (poctivě a opatrně — příspěvků je málo a dosah hodně dělá obsah, ne čas):
 *  1. Každý příspěvek starší než 3 dny (dosah už je ustálený) dostane skóre = ln(dosah / medián dosahu
 *     stejného druhu) — reely a posty se srovnávají zvlášť; skóre je oříznuté na ±1, aby jeden virální
 *     příspěvek nepřehlasoval všechny ostatní.
 *  2. Čas dne: pro každou celou hodinu 7–21 h se vezmou příspěvky do ±1,5 h. Skóre = součet / (počet + 3)
 *     („smrštění“ k nule: málo příspěvků = slabý důkaz). Den v týdnu stejně.
 *  3. Sloty se mění jen při jasném rozdílu (≥ 0,15, tj. zhruba o 15 % vyšší dosah) a dost datech
 *     (čas ≥ 4 příspěvky v okně, den ≥ 4 příspěvky). Jinak zůstane, co je — a důvod se ukáže v okně plánování.
 * Už naplánované příspěvky se nikdy nepřesouvají.
 */
import { getInstagramConfig, graph } from '@/lib/instagram';
import { getSetting, setSetting } from '@/lib/settings';
import { getSlots, saveSlots, type SlotConfig } from '@/lib/postingQueue';

export const AUTO_KEY = 'ig_sloty_auto';
export const ANALYSIS_KEY = 'ig_sloty_analyza';
const REFRESH_MS = 7 * 86400_000;
const SETTLE_MS = 3 * 86400_000;
const K = 3;                // síla „smrštění“ k nule
const MIN_GAIN = 0.15;      // minimální rozdíl skóre pro změnu
const MIN_N_HOUR = 4;
const MIN_N_DAY = 4;       // 7 dnů × 4 ≈ 28 příspěvků, než se dny začnou měnit
const HOURS = Array.from({ length: 15 }, (_, i) => 7 + i); // 7–21 h
const DAY_NAME = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];

export type Analysis = {
  computed_at: string;
  posts: number;
  hours: { hour: number; n: number; score: number }[];
  days: { day: number; n: number; score: number }[];
  before: SlotConfig;
  after: SlotConfig;
  changed: boolean;
  summary: string;
  error?: string;
};

type Post = { at: Date; group: 'REELS' | 'FEED'; reach: number };

async function fetchPosts(): Promise<Post[]> {
  const cfg = await getInstagramConfig();
  if (!cfg?.access_token || !cfg.account_id) throw new Error('Instagram není připojený.');
  const token = cfg.access_token;
  const list = await graph('GET', `${cfg.account_id}/media`, { fields: 'id,timestamp,media_product_type', limit: '50' }, token);
  const posts: Post[] = [];
  for (const m of (list.data ?? []) as { id: string; timestamp: string; media_product_type?: string }[]) {
    const at = new Date(m.timestamp.replace(/\+0000$/, 'Z'));
    if (isNaN(at.getTime()) || Date.now() - at.getTime() < SETTLE_MS) continue;
    try {
      const ins = await graph('GET', `${m.id}/insights`, { metric: 'reach' }, token);
      const reach = Number(ins.data?.[0]?.values?.[0]?.value ?? ins.data?.[0]?.total_value?.value);
      if (reach > 0) posts.push({ at, group: m.media_product_type === 'REELS' ? 'REELS' : 'FEED', reach });
    } catch { /* příspěvek bez statistik (např. smazaný) přeskočit */ }
  }
  return posts;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Čistá analýza (bez sítě) — exportovaná kvůli testu na skutečných číslech. */
export function analyze(posts: Post[], current: SlotConfig): Omit<Analysis, 'computed_at' | 'error'> {
  const med: Record<string, number> = {};
  for (const g of ['REELS', 'FEED'] as const) {
    const r = posts.filter(p => p.group === g).map(p => p.reach);
    if (r.length >= 3) med[g] = median(r); // druh s méně než 3 příspěvky nejde srovnat → vynechat
  }
  const scored = posts.filter(p => med[p.group]).map(p => ({
    hour: p.at.getHours() + p.at.getMinutes() / 60,
    day: p.at.getDay(),
    r: Math.max(-1, Math.min(1, Math.log(p.reach / med[p.group]))),
  }));
  const shrink = (rs: number[]) => rs.reduce((a, b) => a + b, 0) / (rs.length + K);
  const hourWin = (h: number) => scored.filter(p => Math.abs(p.hour - h) <= 1.5).map(p => p.r);

  const hours = HOURS.map(hour => {
    const inWin = scored.filter(p => Math.abs(p.hour - hour) <= 1.5);
    const mean = inWin.length ? inWin.reduce((a, p) => a + p.hour, 0) / inWin.length : hour;
    return { hour, n: inWin.length, score: shrink(inWin.map(p => p.r)), off: Math.abs(mean - hour) };
  });
  const days = [0, 1, 2, 3, 4, 5, 6].map(day => {
    const rs = scored.filter(p => p.day === day).map(p => p.r);
    return { day, n: rs.length, score: shrink(rs) };
  });

  const notes: string[] = [];
  // Čas
  const [ch, cm] = current.time.split(':').map(Number);
  const curRs = hourWin(ch + cm / 60);
  const curScore = shrink(curRs);
  // Shoda skóre (sousední okna sdílí příspěvky) → víc příspěvků, pak hodina nejblíž skutečným časům postů.
  const best = hours.filter(h => h.n >= MIN_N_HOUR)
    .sort((a, b) => Math.round((b.score - a.score) * 100) || b.n - a.n || a.off - b.off)[0];
  let time = current.time;
  if (best && best.score - curScore >= MIN_GAIN && Math.abs(best.hour - (ch + cm / 60)) >= 1) {
    time = `${String(best.hour).padStart(2, '0')}:00`;
    notes.push(`čas ${current.time} → ${time} (kolem ${best.hour} h dosah o ${pct(best.score - curScore)} vyšší, měřeno z ${posts_(best.n)})`);
  } else if (best) {
    notes.push(`čas ${current.time} drží (jiný čas není jasně lepší)`);
  } else {
    notes.push(`čas ${current.time} drží (zatím málo příspěvků na srovnání)`);
  }
  // Dny — vyměnit nejslabší vybraný za jasně lepší nevybraný, dokud to jde
  const sel = new Set(current.days);
  const score = (d: number) => days[d];
  let swapped = 0;
  for (;;) {
    const worst = [...sel].sort((a, b) => score(a).score - score(b).score)[0];
    const cand = days.filter(d => !sel.has(d.day) && d.n >= MIN_N_DAY).sort((a, b) => b.score - a.score)[0];
    if (!cand || worst === undefined || cand.score - score(worst).score < MIN_GAIN) break;
    sel.delete(worst); sel.add(cand.day); swapped++;
    notes.push(`${DAY_NAME[worst]} → ${DAY_NAME[cand.day]} (dosah o ${pct(cand.score - score(worst).score)} vyšší, měřeno z ${posts_(cand.n)})`);
    if (swapped >= 3) break;
  }
  if (!swapped) notes.push(days.some(d => !sel.has(d.day) && d.n >= MIN_N_DAY) ? 'dny drží (žádný jiný den není jasně lepší)' : 'dny drží (na srovnání dnů zatím málo příspěvků)');

  const after: SlotConfig = { days: [...sel], time };
  const changed = time !== current.time || after.days.length !== current.days.length || after.days.some(d => !current.days.includes(d));
  return { posts: scored.length, hours: hours.map(h => ({ hour: h.hour, n: h.n, score: h.score })), days, before: current, after, changed, summary: `Podle ${posts_(scored.length)}: ${notes.join('; ')}.` };
}

const posts_ = (n: number) => `${n} ${n === 1 ? 'příspěvku' : 'příspěvků'}`; // „podle 1 příspěvku / 5 příspěvků“, „o … (4 příspěvků)“
const pct = (dScore: number) => `${Math.round((Math.exp(dScore) - 1) * 100)} %`;

export async function isAuto() { return (await getSetting(AUTO_KEY, '1')) !== '0'; }
export async function setAuto(on: boolean) { await setSetting(AUTO_KEY, on ? '1' : '0'); }

export async function getAnalysis(): Promise<Analysis | null> {
  try { return JSON.parse(await getSetting(ANALYSIS_KEY, '')) as Analysis; } catch { return null; }
}

/** Přepočítá z aktuálních statistik; při zapnutém automatu rovnou nastaví sloty. */
export async function refreshBestTimes(): Promise<Analysis> {
  const current = await getSlots();
  let result: Analysis;
  try {
    const a = analyze(await fetchPosts(), current);
    result = { ...a, computed_at: new Date().toISOString() };
    if (a.changed && await isAuto()) await saveSlots(a.after);
  } catch (e) {
    const prev = await getAnalysis();
    result = {
      ...(prev ?? { posts: 0, hours: [], days: [], before: current, after: current, changed: false, summary: '' }),
      computed_at: new Date().toISOString(),
      error: `Statistiky se nepodařilo načíst: ${e instanceof Error ? e.message : e}`,
    };
  }
  await setSetting(ANALYSIS_KEY, JSON.stringify(result));
  return result;
}

/** Jednou týdně (volá smyčka na pozadí). */
export async function maybeRefreshBestTimes() {
  if (!await isAuto()) return;
  const prev = await getAnalysis();
  const wait = prev?.error ? 86400_000 : REFRESH_MS; // po chybě (výpadek sítě, token) zkusí zas za den
  if (prev && Date.now() - new Date(prev.computed_at).getTime() < wait) return;
  const a = await refreshBestTimes();
  console.log(`[SLOTY] ${a.error ?? a.summary}`);
}
