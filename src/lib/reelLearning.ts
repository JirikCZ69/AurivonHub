/**
 * Samo-učící se střih reelů — z čísel z Instagramu, opatrně a jen se schválením.
 *
 * Vstup: publikované reely z Hubu, které mají uložené parametry střihu (MarketingAsset.parametry_json,
 * ukládá je /api/media/render od 2026-11-19) a ustálené statistiky (snímek „7d", jinak „3d"; 24 h je
 * moc brzy — Meta data dohání až 48 h).
 *
 * Jak se počítá (stejná filozofie jako bestTimes.ts):
 *  1. Skóre reelu = vážený průměr čtyř složek, každá ln(hodnota / medián všech reelů), oříznutá na ±1
 *     (jeden virální reel nepřehlasuje ostatní):
 *       udržení  = průměrná doba sledování / délka reelu   (váha 0,35)
 *       zůstali  = 100 − reels_skip_rate (% neodešlých v 1. 3 s) (0,30)
 *       uložení  = (sdílení + uložení + 1) / (dosah + 10)  (0,20)
 *       dosah    = reach vůči mediánu reelů stejného stáří   (0,15)
 *  2. Každý parametr: reely se rozdělí v mediánu parametru na dvě skupiny (kategorie: podle hodnoty).
 *     Rozdíl = průměr skóre se „smrštěním" k nule: součet / (počet + 3).
 *  3. Návrh jen když: aspoň MIN_REELS reelů celkem, v každé skupině aspoň 4, rozdíl ≥ 0,15 (zhruba
 *     o 15 % lepší), permutační test p ≤ 0,10 (rozdíl není náhoda míchání) a udržení/odchody ukazují
 *     stejným směrem. Nová hodnota se posune k mediánu lepší skupiny, nejvýš o 15 % najednou a jen
 *     v mezích stylu (cv/reel_params.py). Nic se nemění samo — hodinář návrh schválí, jde vrátit.
 *  4. Styl servisního reelu se nemění: pořadí podle postupu, ~60 s, jen pravdivé kapitoly, měkký grade.
 *     Délka, počet kapitol, šablona a úvod jsou jen pozorování. Zvuk se nikdy nemění přímo — jen A/B ukázka.
 */
import prisma from '@/lib/prisma';
import { parseMetrics, type InsightSnapshot } from '@/lib/insights';
import { getSetting, setSetting } from '@/lib/settings';

export const MIN_REELS = 8;
const MIN_GROUP = 4;
const K = 3;
const MIN_GAIN = 0.15;
const MAX_P = 0.10;
const MAX_STEP = 0.15;
const DEFAULTS_KEY = 'reel_strih_vychozi';
const HISTORY_KEY = 'reel_strih_historie';

/** Tovární hodnoty = konstanty v pipeline/cv/story_cutter.py (servis). Meze = cv/reel_params.py TUNABLE. */
export const FACTORY = { avg_shot_sec: 2.4, max_out_sec: 4.2, ending: 'card' as 'card' | 'loop' };
export type ReelDefaults = typeof FACTORY;
export const BOUNDS = { avg_shot_sec: [1.8, 3.2], max_out_sec: [3.2, 5.5] } as const;

/** Parametry střihu jednoho reelu (výstup cv/reel_params.summarize + vstupy z Hubu). */
export type ReelParams = {
  template?: string | null; ending?: string | null; duration_sec?: number | null; story_cuts?: number;
  avg_shot_sec?: number | null; max_shot_sec?: number | null; hook_sec?: number | null; hook_text?: boolean;
  captions?: number; lufs?: number | null; target_story_sec?: number | null; source?: string;
  tuning?: Partial<ReelDefaults> | null;
};

export type ReelSample = { id: number; params: ReelParams; snap: InsightSnapshot };

type Feature = {
  key: string; label: string; kind: 'numeric' | 'category';
  /** apply = změna výchozí hodnoty po schválení · ab = jen A/B ukázka · info = jen pozorování (styl / volba hodináře) */
  mode: 'apply' | 'ab' | 'info';
  value: (p: ReelParams) => number | string | null | undefined;
  unit?: string; why?: string;
};

const FEATURES: Feature[] = [
  { key: 'avg_shot_sec', label: 'Průměrná délka záběru', kind: 'numeric', mode: 'apply', unit: 's', value: p => p.avg_shot_sec },
  { key: 'max_out_sec', label: 'Nejdelší záběr', kind: 'numeric', mode: 'apply', unit: 's', value: p => p.max_shot_sec },
  { key: 'ending', label: 'Konec reelu', kind: 'category', mode: 'apply', value: p => p.ending },
  { key: 'duration_sec', label: 'Délka reelu', kind: 'numeric', mode: 'info', unit: 's', value: p => p.duration_sec, why: 'délku drží styl (~60 s) a volí ji hodinář' },
  { key: 'hook_sec', label: 'Délka úvodního záběru', kind: 'numeric', mode: 'info', unit: 's', value: p => p.hook_sec, why: 'úvod vybírá hodinář z kandidátů' },
  { key: 'captions', label: 'Počet kapitol', kind: 'numeric', mode: 'info', value: p => p.captions, why: 'kapitoly jsou jen pravdivé — kolik jich je, dává servis' },
  { key: 'template', label: 'Šablona', kind: 'category', mode: 'info', value: p => p.template, why: 'šablonu volí hodinář podle záznamu' },
  { key: 'hook_text', label: 'Text v úvodu', kind: 'category', mode: 'info', value: p => (p.hook_text === undefined ? null : p.hook_text ? 'ano' : 'ne') },
  { key: 'lufs', label: 'Hlasitost', kind: 'numeric', mode: 'ab', unit: 'LUFS', value: p => p.lufs, why: 'zvuk se mění jen přes A/B ukázku' },
];

const ENDING_LABEL: Record<string, string> = { card: 'karta', loop: 'smyčka' };

export type Finding = {
  key: string; label: string; mode: Feature['mode'];
  groups: { label: string; n: number; score: number; median?: number }[];
  gain: number; p: number; status: 'recommend' | 'hold' | 'info' | 'ab';
  current?: number | string; proposed?: number | string;
  text: string;
};

export type LearningResult = {
  computed_at: string; reels: number; settled: number; waiting: number; withoutParams: number;
  missing: number; ready: boolean; findings: Finding[]; summary: string;
};

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return NaN;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const clip = (x: number) => Math.max(-1, Math.min(1, x));
const shrink = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length + K);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const pct = (d: number) => `${Math.round((Math.exp(d) - 1) * 100)} %`;
const reels_ = (n: number) => `${n} ${n === 1 ? 'reel' : n >= 2 && n <= 4 ? 'reely' : 'reelů'}`;
const fp = (p: number) => p.toFixed(2).replace('.', ',');
const fmt = (v: number, unit?: string) => `${String(Math.round(v * 10) / 10).replace('.', ',')}${unit ? ` ${unit}` : ''}`;

/** Deterministický generátor (mulberry32) — stejná data = stejný výsledek testu. */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Oboustranný permutační test rozdílu průměrů (2000 zamíchání, pevné semínko). */
function permutationP(a: number[], b: number[]) {
  const obs = Math.abs(mean(a) - mean(b));
  const all = [...a, ...b];
  const rand = rng(all.length * 7919 + a.length);
  const N = 2000;
  let hits = 0;
  for (let i = 0; i < N; i++) {
    const x = [...all];
    for (let j = x.length - 1; j > 0; j--) { const k = Math.floor(rand() * (j + 1)); [x[j], x[k]] = [x[k], x[j]]; }
    if (Math.abs(mean(x.slice(0, a.length)) - mean(x.slice(a.length))) >= obs - 1e-12) hits++;
  }
  return (hits + 1) / (N + 1);
}

/** Složky skóre každého reelu (ln vůči mediánu, oříznuté ±1). Chybějící metrika = složka vynechána. */
export function scoreReels(samples: ReelSample[]) {
  const comp = samples.map(s => {
    const v = s.snap.values;
    const dur = Number(s.params.duration_sec) || 0;
    return {
      watch: v.ig_reels_avg_watch_time > 0 && dur > 0 ? v.ig_reels_avg_watch_time / 1000 / dur : null,
      stay: Number.isFinite(v.reels_skip_rate) ? Math.max(1, 100 - v.reels_skip_rate) : null,
      keep: Number.isFinite(v.reach) ? ((v.shares ?? 0) + (v.saved ?? 0) + 1) / (v.reach + 10) : null,
      reach: v.reach > 0 ? v.reach : null,
      key: s.snap.key,
    };
  });
  const med = (f: (c: (typeof comp)[number]) => number | null, sel = comp) => median(sel.map(f).filter((x): x is number => x !== null));
  const mWatch = med(c => c.watch), mStay = med(c => c.stay), mKeep = med(c => c.keep);
  return comp.map(c => {
    // dosah roste s věkem příspěvku → srovnávat se stejně starými (když jich je aspoň 3)
    const peers = comp.filter(x => x.key === c.key);
    const mReach = med(x => x.reach, peers.length >= 3 ? peers : comp);
    const parts: [number, number | null][] = [
      [0.35, c.watch !== null ? clip(Math.log(c.watch / mWatch)) : null],
      [0.30, c.stay !== null ? clip(Math.log(c.stay / mStay)) : null],
      [0.20, c.keep !== null ? clip(Math.log(c.keep / mKeep)) : null],
      [0.15, c.reach !== null ? clip(Math.log(c.reach / mReach)) : null],
    ];
    const have = parts.filter(([, x]) => x !== null && Number.isFinite(x)) as [number, number][];
    const w = have.reduce((a, [wi]) => a + wi, 0);
    const retention = [parts[0][1], parts[1][1]].filter((x): x is number => x !== null && Number.isFinite(x));
    return {
      score: w ? have.reduce((a, [wi, x]) => a + wi * x, 0) / w : 0,
      retention: retention.length ? mean(retention) : 0,
    };
  });
}

type Scored = { score: number; retention: number };
type Evaluated = { finding: Finding; clear: boolean; feature: Feature };

/** Test jednoho parametru: dvě skupiny (medián / dvě nejčastější hodnoty), smrštěný rozdíl, permutační p. */
function evaluate(f: Feature, samples: ReelSample[], scores: Scored[], current: ReelDefaults): Evaluated | null {
  const rows = samples.map((s, i) => ({ v: f.value(s.params), ...scores[i] })).filter(r => r.v !== null && r.v !== undefined);
  let A: typeof rows, B: typeof rows, la: string, lb: string;
  if (f.kind === 'numeric') {
    const num = rows.map(r => ({ ...r, v: Number(r.v) })).filter(r => Number.isFinite(r.v));
    const m = median(num.map(r => r.v));
    A = num.filter(r => r.v <= m); B = num.filter(r => r.v > m);
    la = `≤ ${fmt(m, f.unit)}`; lb = `> ${fmt(m, f.unit)}`;
  } else {
    const counts = new Map<string, number>();
    rows.forEach(r => counts.set(String(r.v), (counts.get(String(r.v)) ?? 0) + 1));
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => k);
    if (top.length < 2) return null; // všechny reely stejné → není co srovnat
    A = rows.filter(r => String(r.v) === top[0]); B = rows.filter(r => String(r.v) === top[1]);
    la = ENDING_LABEL[top[0]] ?? top[0]; lb = ENDING_LABEL[top[1]] ?? top[1];
  }
  if (!A.length || !B.length) return null;
  const sa = shrink(A.map(r => r.score)), sb = shrink(B.map(r => r.score));
  const gain = sb - sa; // > 0 → skupina B je lepší
  const p = permutationP(A.map(r => r.score), B.map(r => r.score));
  const better = gain >= 0 ? B : A;
  const worse = gain >= 0 ? A : B;
  const retentionAgrees = mean(better.map(r => r.retention)) - mean(worse.map(r => r.retention)) > 0;
  const groups = [
    { label: la, n: A.length, score: +sa.toFixed(3), ...(f.kind === 'numeric' ? { median: +median(A.map(r => Number(r.v))).toFixed(2) } : {}) },
    { label: lb, n: B.length, score: +sb.toFixed(3), ...(f.kind === 'numeric' ? { median: +median(B.map(r => Number(r.v))).toFixed(2) } : {}) },
  ];
  const enough = A.length >= MIN_GROUP && B.length >= MIN_GROUP;
  const clear = enough && Math.abs(gain) >= MIN_GAIN && p <= MAX_P && retentionAgrees;
  const betterLabel = gain >= 0 ? lb : la;
  const evidence = `${betterLabel}: skóre o ${pct(Math.abs(gain))} lepší (${A.length} vs ${B.length} reelů, p = ${fp(p)})`;
  const base: Finding = { key: f.key, label: f.label, mode: f.mode, groups, gain: +gain.toFixed(3), p: +p.toFixed(3), status: 'hold', text: '' };
  const out = (finding: Finding): Evaluated => ({ finding, clear, feature: f });

  if (!clear) {
    const reason = !enough ? `v jedné skupině méně než ${MIN_GROUP} reely` : Math.abs(gain) < MIN_GAIN ? `rozdíl jen ${pct(Math.abs(gain))}`
      : p > MAX_P ? `rozdíl může být náhoda (p = ${fp(p)})` : 'udržení diváků ukazuje opačně';
    return out({ ...base, status: f.mode === 'apply' ? 'hold' : 'info', text: `${f.label}: beze změny — ${reason}.` });
  }
  if (f.mode === 'info') return out({ ...base, status: 'info', text: `${f.label}: ${evidence}. Jen pozorování — ${f.why}.` });
  if (f.mode === 'ab') return out({ ...base, status: 'ab', text: `${f.label}: ${evidence}. Zvuk se nemění přímo — nabídnu A/B ukázku k poslechu.` });

  if (f.key === 'ending') {
    const winner = String(better[0].v);
    if (winner === current.ending) return out({ ...base, status: 'hold', text: `${f.label}: výchozí ${ENDING_LABEL[winner]} už je ta lepší (${evidence}).` });
    return out({ ...base, status: 'recommend', current: current.ending, proposed: winner,
      text: `${f.label}: výchozí ${ENDING_LABEL[current.ending]} → ${ENDING_LABEL[winner] ?? winner} (${evidence}).` });
  }
  const k = f.key as 'avg_shot_sec' | 'max_out_sec';
  const cur = current[k];
  const target = median(better.map(r => Number(r.v)));
  const step = Math.max(-MAX_STEP * cur, Math.min(MAX_STEP * cur, target - cur));
  const [lo, hi] = BOUNDS[k];
  const proposed = Math.round(Math.max(lo, Math.min(hi, cur + step)) * 10) / 10;
  if (Math.abs(proposed - cur) < 0.1) {
    return out({ ...base, status: 'hold', text: `${f.label}: ${evidence} — výchozí ${fmt(cur, 's')} už tomu odpovídá${proposed === lo || proposed === hi ? ' (nebo je na mezi stylu)' : ''}.` });
  }
  return out({ ...base, status: 'recommend', current: cur, proposed,
    text: `${f.label}: ${fmt(cur, 's')} → ${fmt(proposed, 's')} (${evidence}; posun nejvýš o 15 % najednou, mez stylu ${fmt(lo)}–${fmt(hi, 's')}).` });
}

/** Odečte vliv už prokázaných parametrů (číselný: přímka, kategorie: průměr skupiny) — zbytek se testuje znovu. */
function residualize(samples: ReelSample[], scores: Scored[], by: Feature[]): Scored[] {
  const cur = scores.map(s => ({ ...s }));
  for (const f of by) {
    const vals = samples.map(s => f.value(s.params));
    const idx = vals.map((_, i) => i).filter(i => vals[i] !== null && vals[i] !== undefined);
    for (const field of ['score', 'retention'] as const) {
      if (f.kind === 'numeric') {
        const xs = idx.map(i => Number(vals[i])), ys = idx.map(i => cur[i][field]);
        const mx = mean(xs);
        const my = mean(ys);
        const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
        const slope = sxx > 0 ? xs.reduce((a, x, j) => a + (x - mx) * (ys[j] - my), 0) / sxx : 0;
        idx.forEach((i, j) => { cur[i][field] = ys[j] - slope * (xs[j] - mx); });
      } else {
        const groups = new Map<string, number[]>();
        idx.forEach(i => { const g = String(vals[i]); groups.set(g, [...(groups.get(g) ?? []), cur[i][field]]); });
        const all = mean(idx.map(i => cur[i][field]));
        const gm = new Map([...groups.entries()].map(([g, xs]) => [g, mean(xs)]));
        idx.forEach(i => { cur[i][field] = cur[i][field] - gm.get(String(vals[i]))! + all; });
      }
    }
  }
  return cur;
}

/** Čistá analýza (bez DB) — exportovaná kvůli testům na syntetických i skutečných číslech. */
export function analyzeReels(samples: ReelSample[], current: ReelDefaults): Omit<LearningResult, 'computed_at' | 'waiting' | 'withoutParams' | 'reels'> {
  const settled = samples.length;
  const missing = Math.max(0, MIN_REELS - settled);
  if (missing > 0) {
    return { settled, missing, ready: false, findings: [], summary: `Sbírám data: ${reels_(settled)} se statistikami z ${MIN_REELS} potřebných — chybí ${missing}. Do té doby se nic nemění.` };
  }
  const scores = scoreReels(samples);
  const evaluated = FEATURES.map(f => evaluate(f, samples, scores, current)).filter((e): e is Evaluated => e !== null);
  // Zkreslení (confounding): v malém vzorku se dva parametry často pohybují spolu. Nejsilnější prokázaný
  // vliv se odečte a další parametr musí obstát i potom — jinak by se měnilo něco, co za rozdíl nemůže.
  const accepted: Feature[] = [];
  const order = evaluated.filter(e => e.clear).sort((a, b) => a.finding.p - b.finding.p || Math.abs(b.finding.gain) - Math.abs(a.finding.gain));
  for (const e of order) {
    if (accepted.length) {
      const again = evaluate(e.feature, samples, residualize(samples, scores, accepted), current);
      if (!again?.clear) {
        const by = accepted.map(f => f.label.toLowerCase()).join(', ');
        e.finding = { ...e.finding, status: e.feature.mode === 'apply' ? 'hold' : 'info', proposed: undefined,
          text: `${e.feature.label}: beze změny — rozdíl vysvětluje ${by} (po jeho odečtení už nevychází).` };
        continue;
      }
    }
    accepted.push(e.feature);
  }
  const findings = evaluated.map(e => e.finding);
  const recs = findings.filter(f => f.status === 'recommend' || f.status === 'ab');
  return {
    settled, missing: 0, ready: true, findings,
    summary: recs.length ? `Podle ${reels_(settled)}: ${recs.length} ${recs.length === 1 ? 'návrh' : 'návrhy'} ke schválení.` : `Podle ${reels_(settled)}: žádný parametr není jasně lepší — výchozí hodnoty drží.`,
  };
}

/** Ustálený snímek statistik: 7d, jinak 3d (24 h je moc brzy). */
export function settledSnapshot(json: string | null | undefined): InsightSnapshot | null {
  const m = parseMetrics(json);
  return m.snapshots.find(s => s.key === '7d') ?? m.snapshots.find(s => s.key === '3d') ?? null;
}

export function parseParams(json: string | null | undefined): ReelParams | null {
  try { const v = json ? JSON.parse(json) : null; return v && typeof v === 'object' && !Array.isArray(v) ? v as ReelParams : null; } catch { return null; }
}

export async function getReelDefaults(): Promise<ReelDefaults> {
  try {
    const v = JSON.parse(await getSetting(DEFAULTS_KEY, '{}')) as Partial<ReelDefaults>;
    const num = (x: unknown, k: keyof typeof BOUNDS) => {
      const n = Number(x);
      return Number.isFinite(n) ? Math.max(BOUNDS[k][0], Math.min(BOUNDS[k][1], n)) : FACTORY[k];
    };
    return {
      avg_shot_sec: num(v.avg_shot_sec, 'avg_shot_sec'),
      max_out_sec: num(v.max_out_sec, 'max_out_sec'),
      ending: v.ending === 'loop' ? 'loop' : 'card',
    };
  } catch { return { ...FACTORY }; }
}

/** Ladění pro střihač: jen hodnoty, které se liší od továrních (jinak střihač beze změny). */
export function tuningFor(d: ReelDefaults): Record<string, number> | null {
  const t: Record<string, number> = {};
  if (d.avg_shot_sec !== FACTORY.avg_shot_sec) t.avg_shot_sec = d.avg_shot_sec;
  if (d.max_out_sec !== FACTORY.max_out_sec) t.max_out_sec = d.max_out_sec;
  return Object.keys(t).length ? t : null;
}

export type HistoryEntry = { at: string; key: string; from: number | string; to: number | string; reason: string; reverted_at?: string };

export async function getHistory(): Promise<HistoryEntry[]> {
  try { const v = JSON.parse(await getSetting(HISTORY_KEY, '[]')); return Array.isArray(v) ? v : []; } catch { return []; }
}

/** Stav učení z DB (bez sítě — statistiky stahuje insights.ts). */
export async function getReelLearning(): Promise<LearningResult & { defaults: ReelDefaults; factory: ReelDefaults; history: HistoryEntry[] }> {
  const published = await prisma.marketingAsset.findMany({
    where: { typ: 'REEL', stav: 'PUBLISHED', ig_post_id: { not: null } },
    select: { id: true, parametry_json: true, metriky_json: true },
  });
  const samples: ReelSample[] = [];
  let waiting = 0, withoutParams = 0;
  for (const a of published) {
    const params = parseParams(a.parametry_json);
    if (!params) { withoutParams++; continue; }
    const snap = settledSnapshot(a.metriky_json);
    if (!snap) { waiting++; continue; }
    samples.push({ id: a.id, params, snap });
  }
  const defaults = await getReelDefaults();
  const r = analyzeReels(samples, defaults);
  const notes = [waiting ? `${reels_(waiting)} čeká na statistiky po 3 dnech` : '', withoutParams ? `${reels_(withoutParams)} bez uložených parametrů (starší)` : ''].filter(Boolean);
  return {
    ...r, reels: published.length, waiting, withoutParams, computed_at: new Date().toISOString(),
    summary: notes.length ? `${r.summary} (${notes.join(', ')}.)` : r.summary,
    defaults, factory: { ...FACTORY }, history: await getHistory(),
  };
}

export class LearningError extends Error { constructor(msg: string, public status = 400) { super(msg); } }

/** Schválení návrhu: jen když ho aktuální data pořád doporučují (žádné schválení zastaralého čísla). */
export async function applyRecommendation(key: string, expected: number | string) {
  const now = await getReelLearning();
  const f = now.findings.find(x => x.key === key && x.status === 'recommend');
  if (!f || f.proposed === undefined) throw new LearningError('Tenhle návrh už neplatí — data se mezitím změnila.', 409);
  if (String(f.proposed) !== String(expected)) throw new LearningError('Návrh se mezitím změnil — obnovte stránku.', 409);
  const d = { ...now.defaults, [key]: f.proposed } as ReelDefaults;
  const hist = await getHistory();
  hist.push({ at: new Date().toISOString(), key, from: f.current!, to: f.proposed, reason: f.text });
  await setSetting(DEFAULTS_KEY, JSON.stringify(d));
  await setSetting(HISTORY_KEY, JSON.stringify(hist.slice(-50)));
  return d;
}

/** Vrátí poslední schválenou (a ještě nevrácenou) změnu. */
export async function revertLast() {
  const hist = await getHistory();
  const last = [...hist].reverse().find(h => !h.reverted_at);
  if (!last) throw new LearningError('Není co vrátit.', 409);
  const d = { ...(await getReelDefaults()), [last.key]: last.from } as ReelDefaults;
  last.reverted_at = new Date().toISOString();
  await setSetting(DEFAULTS_KEY, JSON.stringify(d));
  await setSetting(HISTORY_KEY, JSON.stringify(hist));
  return d;
}
