/**
 * Fáze 2 — hledání úvodního záběru (hooku) reelu.
 *
 * 1. Lokálně a zdarma (pipeline/cv/hook_scout.py): pohyb, klapnutí, ostrost, světlo, značky ze Studia
 *    → ~10 kandidátů na natáčení, každý s 2s klipem.
 * 2. Volitelně Gemini free tier (Nastavení → „AI analýza videa", výchozí VYPNUTO):
 *    a) Flash-Lite projde video natáčení v nízkém rozlišení a popíše, co se kdy děje + jak je to zajímavé,
 *    b) silnější Flash ohodnotí jen klipy kandidátů a vybere 3 nejlepší s důvodem a textem hooku.
 *    Když Gemini selže nebo je vypnuté, hooky vyberou samotná lokální čísla (a UI to přizná).
 */
import fsp from 'fs/promises';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import prisma from '@/lib/prisma';
import { orderFolder } from '@/lib/workspace';
import { GeminiQuotaError, isOfflineOnly, queryGeminiParts, type GeminiPart } from '@/lib/llm';
import { getSetting, SETTINGS } from '@/lib/settings';
import { normalizePhase, PHASE_PROMPT_LIST } from '@/lib/servicePhases';

const PIPELINE_DIR = ['C:', 'Aurivon', 'pipeline'].join(path.sep);
const SCOUT = path.join(PIPELINE_DIR, 'cv', 'hook_scout.py');
const FFMPEG = ['C:', 'ffmpeg', 'bin', 'ffmpeg.exe'].join(path.sep);
const GEMINI_BASE = 'https://generativelanguage.googleapis.com';
const TIMELINE_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
const RANK_MODEL = process.env.GEMINI_STRONG_MODEL || 'gemini-flash-latest';
/** Delší video se posílá po částech — free tier má limit tokenů za minutu. */
const OVERVIEW_CHUNK_SEC = 12 * 60;
const CHIRP_REMOVAL_FILTER = "firequalizer=gain_entry='entry(0,0);entry(15000,0);entry(16500,-80);entry(24000,-80)'";

export interface HookCandidate {
  rank: number; action: number; video: string; proxy: string | null;
  start_sec: number; end_sec: number; t_abs: number | null; note: string | null;
  score_local: number; reason_local: string; features: Record<string, number>; clip: string | null;
  zaznam_id?: number;
}
export interface TimelineSegment { file_id: number; start_sec: number; end_sec: number; co: string; zajimavost: number; problem: string | null; faze?: string | null }
export interface SessionAnalysis {
  version: 1;
  candidates: HookCandidate[];
  timeline: TimelineSegment[];
  gemini: { tried: boolean; ok: boolean; error?: string; model?: string; at?: string };
  at: string;
}
export interface ReelHook {
  video: string; proxy: string | null; start_sec: number; end_sec: number; t_abs: number | null;
  clip: string | null; score: number; score_local: number; reason: string; text: string | null;
  source: 'gemini' | 'local'; zaznam_id?: number; co?: string | null;
}

export async function geminiVideoEnabled() {
  return !(await isOfflineOnly()) && (await getSetting(SETTINGS.geminiVideo, '0')) === '1';
}

/* ---------- pomocné ---------- */

function run(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, {
      cwd: PIPELINE_DIR, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true, encoding: 'utf-8',
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`${err.message}\n${(stderr || '').slice(-800)}`.trim()));
      resolve(stdout);
    });
  });
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Značky natáčení jako akce ve videu (stejně jako pro střih). */
export async function sessionActions(zaznamId: number) {
  const [files, marks] = await Promise.all([
    prisma.zaznamSoubor.findMany({ where: { zaznam_id: zaznamId, stav: 'READY', t0_ms: { not: null }, trvani_s: { not: null } } }),
    prisma.studioZnacka.findMany({ where: { zaznam_id: zaznamId }, orderBy: { start_ms: 'asc' } }),
  ]);
  const actions = [];
  for (const m of marks) {
    const f = files.find(f => m.start_ms >= f.t0_ms! && m.start_ms < f.t0_ms! + f.trvani_s! * 1000);
    if (!f) continue;
    actions.push({
      video: f.cesta, proxy: f.proxy_cesta, duration: f.trvani_s, file_id: f.id,
      start_sec: +((m.start_ms - f.t0_ms!) / 1000).toFixed(3),
      end_sec: +(Math.min(f.trvani_s!, ((m.konec_ms ?? m.start_ms) - f.t0_ms!) / 1000)).toFixed(3),
      note: m.poznamka, t_abs: m.start_ms,
    });
  }
  return { files, actions };
}

/* ---------- 1. lokální analýza ---------- */

async function localCandidates(zaznamId: number, actions: unknown[], outDir: string): Promise<HookCandidate[]> {
  const tmp = path.join(os.tmpdir(), `aurivon_scout_${zaznamId}_${Date.now()}.json`);
  await fsp.writeFile(tmp, JSON.stringify({ actions }), 'utf-8');
  try {
    await fsp.rm(outDir, { recursive: true, force: true });
    const out = await run('python', [SCOUT, '--story-json', tmp, '--out-dir', outDir, '--max', '10'], 15 * 60_000);
    const parsed = JSON.parse(out.trim().split(/\r?\n/).pop() || '{}');
    if (parsed.error) throw new Error(parsed.error);
    return (parsed.candidates as HookCandidate[]).map(c => ({ ...c, zaznam_id: zaznamId }));
  } finally {
    await fsp.rm(tmp, { force: true });
  }
}

/* ---------- 2a. Gemini: popis videa (Flash-Lite) ---------- */

async function uploadToGemini(filePath: string, mime: string): Promise<{ name: string; uri: string }> {
  const key = process.env.GEMINI_API_KEY!.trim();
  const size = (await fsp.stat(filePath)).size;
  const start = await fetch(`${GEMINI_BASE}/upload/v1beta/files`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': key, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(size), 'X-Goog-Upload-Header-Content-Type': mime,
      'Content-Type': 'application/json',
    },
    // Bez jména zákazníka / zakázky — Google vidí jen obecný název.
    body: JSON.stringify({ file: { display_name: 'aurivon_workshop_overview' } }),
    signal: AbortSignal.timeout(60_000),
  });
  const uploadUrl = start.headers.get('x-goog-upload-url');
  if (!start.ok || !uploadUrl) throw new Error(`Gemini upload start HTTP ${start.status}: ${(await start.text()).slice(0, 200)}`);
  const up = await fetch(uploadUrl, {
    method: 'POST',
    headers: { 'Content-Length': String(size), 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
    body: await fsp.readFile(filePath),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!up.ok) throw new Error(`Gemini upload HTTP ${up.status}: ${(await up.text()).slice(0, 200)}`);
  let file = (await up.json()).file as { name: string; uri: string; state: string };
  for (let i = 0; file.state === 'PROCESSING' && i < 120; i++) {
    await sleep(3000);
    const r = await fetch(`${GEMINI_BASE}/v1beta/${file.name}`, { headers: { 'x-goog-api-key': key } });
    if (r.ok) file = await r.json();
  }
  if (file.state !== 'ACTIVE') throw new Error(`Gemini soubor není připravený (${file.state})`);
  return file;
}

async function deleteFromGemini(name: string) {
  await fetch(`${GEMINI_BASE}/v1beta/${name}`, {
    method: 'DELETE', headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY!.trim() },
  }).catch(() => {});
}

const toSec = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const m = String(v ?? '').trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2}(?:\.\d+)?)$/);
  if (m) return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { /* níže */ }
  const m = text.match(/[[{][\s\S]*[\]}]/);
  return m ? JSON.parse(m[0]) : null;
}

const TIMELINE_PROMPT = (watch: string, offsetSec: number) => `Video je záznam z ponku hodinářského ateliéru: servis mechanických hodinek ${watch}.
Kamera (iPhone na stojanu) snímá shora strojek/hodinky, hodinář pracuje pinzetou a šroubováky. Zvuk = dílna.

Popiš chronologicky, co se ve videu děje. Rozděl ho na úseky dlouhé 3–40 s. Pro každý úsek vrať:
- "start", "konec": čas ve videu ve formátu MM:SS
- "co": krátce česky, co hodinář dělá a s jakým dílem (např. „vyjímá strojek z pouzdra", „sundává ciferník", „povoluje šroubek můstku"). Piš JEN to, co je ve videu opravdu vidět. Když si nejsi jistý dílem, napiš obecně („vyjímá malý díl").
- "zajimavost": 0–10, jak moc by tenhle moment zastavil diváka Instagramu v prvních 2 vteřinách. Vysoko: odhalení strojku, sundání ciferníku/ručiček, rozkmit setrvačky, díl vyjíždí ven, detail rubínů. Nízko: hledání nářadí, přesouvání, ruka zakrývá záběr, nic se neděje.
- "problem": null, nebo krátce „rozmazané", „ruka zakrývá", „tma", „mimo záběr".
- "faze": fáze servisu, do které úsek patří — PŘESNĚ jedna z: ${PHASE_PROMPT_LIST}. Když úsek do žádné jasně nepatří (hledání nářadí, přesouvání, ukazování), dej null.

Odpověz POUZE JSON polem objektů s klíči start, konec, co, zajimavost, problem, faze.${offsetSec ? ` (Toto je část videa, časy počítej od začátku této části.)` : ''}`;

async function makeOverview(src: string, startSec: number, durSec: number, out: string) {
  await run(FFMPEG, ['-v', 'error', '-y', '-ss', String(startSec), '-t', String(durSec), '-i', src,
    '-vf', 'fps=2,scale=360:-2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '32', '-pix_fmt', 'yuv420p',
    '-af', `${CHIRP_REMOVAL_FILTER},aresample=16000`, '-ac', '1', '-c:a', 'aac', '-b:a', '32k', '-movflags', '+faststart', out], 30 * 60_000);
}

export async function geminiTimeline(files: { id: number; proxy_cesta: string | null; cesta: string; trvani_s: number | null }[], watch: string) {
  const segments: TimelineSegment[] = [];
  for (const f of files) {
    const src = f.proxy_cesta || f.cesta;
    const total = f.trvani_s ?? 0;
    for (let off = 0; off < total; off += OVERVIEW_CHUNK_SEC) {
      const dur = Math.min(OVERVIEW_CHUNK_SEC, total - off);
      if (dur < 3) break;
      const tmp = path.join(os.tmpdir(), `aurivon_overview_${f.id}_${off}_${Date.now()}.mp4`);
      let uploaded: { name: string; uri: string } | null = null;
      try {
        await makeOverview(src, off, dur, tmp);
        uploaded = await uploadToGemini(tmp, 'video/mp4');
        const text = await queryGeminiParts(
          [{ file_data: { mime_type: 'video/mp4', file_uri: uploaded.uri } }, { text: TIMELINE_PROMPT(watch, off) }],
          { model: TIMELINE_MODEL, jsonFormat: true, temperature: 0.2, maxOutputTokens: 8192, mediaResolution: 'MEDIA_RESOLUTION_LOW', timeoutMs: 180_000, patient: true },
        );
        const arr = parseJson(text);
        if (!Array.isArray(arr)) throw new Error('Gemini nevrátil pole úseků');
        for (const s of arr as Record<string, unknown>[]) {
          const a = toSec(s.start), b = toSec(s.konec ?? s.end);
          if (a === null || b === null || b <= a) continue;
          segments.push({
            file_id: f.id, start_sec: +(off + a).toFixed(2), end_sec: +Math.min(total, off + b).toFixed(2),
            co: String(s.co ?? '').slice(0, 160), zajimavost: Math.max(0, Math.min(10, Number(s.zajimavost) || 0)),
            problem: s.problem ? String(s.problem).slice(0, 60) : null,
            faze: normalizePhase(s.faze),
          });
        }
      } finally {
        await fsp.rm(tmp, { force: true });
        if (uploaded) await deleteFromGemini(uploaded.name); // nic nenechávat na serverech Google
      }
    }
  }
  return segments;
}

/* ---------- analýza natáčení (fronta po přípravě videa) ---------- */

const cap = (v: string) => v.replace(/(^|\s)(\p{L})/gu, (_, sp: string, ch: string) => sp + ch.toUpperCase());
const watchName = (z: { znacka: string | null; model: string | null }) => cap([z.znacka, z.model].filter(Boolean).join(' ')) || 'neznámé značky';

/**
 * Analýza jednoho natáčení: lokální kandidáti vždy, popis videa od Gemini jen když je zapnuté.
 * onlyGemini = lokální část už je hotová, doplní se jen Gemini (po zapnutí v Nastavení).
 */
export async function analyzeSession(zaznamId: number, { onlyGemini = false } = {}) {
  const z = await prisma.zaznam.findUnique({ where: { id: zaznamId }, include: { zakazka: true } });
  if (!z) return;
  await prisma.zaznam.update({ where: { id: zaznamId }, data: { analyza_stav: 'RUNNING', analyza_chyba: null } });
  const started = Date.now();
  try {
    const prev: SessionAnalysis | null = z.analyza_json ? JSON.parse(z.analyza_json) : null;
    const { files, actions } = await sessionActions(zaznamId);
    const outDir = path.join(orderFolder(z.zakazka, true)!, 'footage', 'hooks', `natoceni_${zaznamId}`);
    const candidates = onlyGemini && prev ? prev.candidates : actions.length ? await localCandidates(zaznamId, actions, outDir) : [];

    const result: SessionAnalysis = {
      version: 1, candidates, timeline: prev?.timeline ?? [], gemini: prev?.gemini ?? { tried: false, ok: false }, at: new Date().toISOString(),
    };
    if (await geminiVideoEnabled()) {
      try {
        result.timeline = await geminiTimeline(files, watchName(z.zakazka));
        result.gemini = { tried: true, ok: true, model: TIMELINE_MODEL, at: new Date().toISOString() };
      } catch (err) {
        result.gemini = { tried: true, ok: false, error: (err instanceof Error ? err.message : String(err)).slice(0, 400), at: new Date().toISOString() };
        console.warn(`[HOOKS] Gemini popis natáčení #${zaznamId} selhal:`, result.gemini.error);
      }
    }
    await prisma.zaznam.update({
      where: { id: zaznamId },
      data: { analyza_stav: 'READY', analyza_json: JSON.stringify(result), analyza_chyba: result.gemini.tried && !result.gemini.ok ? `Gemini: ${result.gemini.error}` : null },
    });
    console.log(`[HOOKS] Natáčení #${zaznamId}: ${candidates.length} kandidátů, popis Gemini ${result.timeline.length} úseků, ${Math.round((Date.now() - started) / 1000)} s`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[HOOKS] Analýza natáčení #${zaznamId} selhala:`, msg);
    await prisma.zaznam.update({ where: { id: zaznamId }, data: { analyza_stav: 'FAILED', analyza_chyba: msg.slice(0, 1000) } }).catch(() => {});
  }
}

/** Další natáčení, které čeká na analýzu (volá fronta, když nic nepřipravuje). */
export async function nextSessionToAnalyze(): Promise<{ id: number; onlyGemini: boolean } | null> {
  const fresh = await prisma.zaznam.findFirst({
    where: { stav: 'READY', analyza_stav: null, znacky: { some: {} } }, orderBy: { id: 'asc' }, select: { id: true },
  });
  if (fresh) return { id: fresh.id, onlyGemini: false };
  if (!(await geminiVideoEnabled())) return null;
  // Gemini zapnuté později → doplnit popis tam, kde se ještě nezkoušel (neúspěch se sám neopakuje).
  const done = await prisma.zaznam.findMany({ where: { stav: 'READY', analyza_stav: 'READY' }, select: { id: true, analyza_json: true } });
  const todo = done.find(z => { try { return !JSON.parse(z.analyza_json || '{}').gemini?.tried; } catch { return false; } });
  return todo ? { id: todo.id, onlyGemini: true } : null;
}

/* ---------- 2b. výběr 3 hooků pro reel ---------- */

const RANK_PROMPT = (watch: string, n: number) => `Jsi střihač Instagram Reels pro hodinářský ateliér (servis hodinek ${watch}).
Dostal jsi ${n} krátkých klipů (každý 2 s). Každý je kandidát na ÚVODNÍ záběr reelu — rozhoduje, jestli divák nepřescrolluje.
Ohodnoť každý klip 0–100 podle:
1. první snímek: zastaví palec? je ostrý, čitelný, strojek/díl je vidět?
2. je hned jasné, co se děje?
3. moment překvapení nebo odhalení (díl jde ven, odkryje se strojek, setrvačka se rozkmitá…),
4. zvuk (výrazné cvaknutí pomáhá),
5. trest: ruka/prst přes záběr, rozmazání, tma, nic se neděje.

Odpověz POUZE JSON: {"hodnoceni":[{"klip":1,"skore":0-100,"proc":"1 krátká věta česky","text":"háček na úvod videa"}]}

"text" = háček (hook), který diváka udrží, NE popis toho, co je v záběru:
- česky, 3–6 slov, bez emoji, bez hashtagů, bez vykřičníků, nejvýš jedna otázka,
- vyvolá zvědavost nebo slíbí odměnu (co uvidí, když zůstane), např. „Co skrývá tenhle strojek?",
  „Takhle se rozebírá ${watch}", „Uvnitř jsou desítky dílů", „Pod ciferníkem je tohle",
- ŠPATNĚ (jen popisuje): „Detail strojku", „Hodinář pracuje pinzetou", „Otevírání pouzdra",
- jen pravdivé věci: žádné vymyšlené roky, ceny, počty dílů ani tvrzení o stavu, které z klipu nejsou jisté
  (počet dílů jen obecně „desítky dílů", když jsou vidět).`;

export async function geminiRank(cands: HookCandidate[], watch: string) {
  const parts: GeminiPart[] = [];
  const usable: HookCandidate[] = [];
  for (const c of cands) {
    if (!c.clip) continue;
    const data = await fsp.readFile(c.clip).catch(() => null);
    if (!data) continue;
    usable.push(c);
    parts.push({ text: `Klip ${usable.length}:` }, { inline_data: { mime_type: 'video/mp4', data: data.toString('base64') } });
  }
  if (usable.length < 2) throw new Error('Málo klipů pro hodnocení');
  parts.push({ text: RANK_PROMPT(watch, usable.length) });
  // Silnější Flash má na free tieru jen ~20 požadavků denně → po vyčerpání hodnotí Flash-Lite.
  let model = RANK_MODEL;
  let text: string;
  try {
    text = await queryGeminiParts(parts, { model, jsonFormat: true, temperature: 0.2, maxOutputTokens: 4096, timeoutMs: 120_000, patient: true });
  } catch (err) {
    if (!(err instanceof GeminiQuotaError) || RANK_MODEL === TIMELINE_MODEL) throw err;
    console.warn(`[HOOKS] ${err.message} Hodnotím přes ${TIMELINE_MODEL}.`);
    model = TIMELINE_MODEL;
    text = await queryGeminiParts(parts, { model, jsonFormat: true, temperature: 0.2, maxOutputTokens: 4096, timeoutMs: 120_000, patient: true });
  }
  const parsed = parseJson(text) as { hodnoceni?: { klip: number; skore: number; proc?: string; text?: string }[] } | null;
  const rows = parsed?.hodnoceni;
  if (!Array.isArray(rows) || !rows.length) throw new Error('Gemini nevrátil hodnocení klipů');
  return { model, rows: rows
    .filter(r => Number.isInteger(Number(r.klip)) && usable[Number(r.klip) - 1])
    .map(r => ({ c: usable[Number(r.klip) - 1], skore: Math.max(0, Math.min(100, Number(r.skore) || 0)), proc: String(r.proc ?? '').slice(0, 200), text: r.text ? String(r.text).slice(0, 60) : null })) };
}

/** Nejzajímavější úsek popisu od Gemini, který kandidát překrývá. */
function timelineFor(c: HookCandidate, timeline: TimelineSegment[], fileOf: Map<string, number>) {
  const fid = fileOf.get(c.video);
  return timeline
    .filter(s => s.file_id === fid && s.start_sec < c.end_sec && s.end_sec > c.start_sec)
    .sort((a, b) => b.zajimavost - a.zajimavost)[0] ?? null;
}

/**
 * 3 hooky pro reel z vybraných natáčení. Chybí-li analýza natáčení, udělá ji teď (lokálně ~15 s).
 * Vrací i zdroj (gemini / local), aby UI nepředstíralo AI hodnocení, které neproběhlo.
 */
export async function pickReelHooks(zaznamIds: number[]): Promise<{ hooks: ReelHook[]; source: 'gemini' | 'local'; note: string | null }> {
  const sessions = [];
  for (const id of zaznamIds) {
    let z = await prisma.zaznam.findUnique({ where: { id }, include: { zakazka: true, soubory: true } });
    if (!z) continue;
    if (z.analyza_stav !== 'READY') {
      await analyzeSession(id);
      z = await prisma.zaznam.findUnique({ where: { id }, include: { zakazka: true, soubory: true } });
    }
    if (z?.analyza_json) sessions.push({ z, a: JSON.parse(z.analyza_json) as SessionAnalysis });
  }
  if (!sessions.length) return { hooks: [], source: 'local', note: 'Natáčení nemá analýzu.' };
  const watch = watchName(sessions[0].z.zakazka);

  // Kombinované skóre: lokální čísla + (když je) zajímavost z popisu Gemini.
  const pool = sessions.flatMap(({ z, a }) => {
    const fileOf = new Map(z.soubory.map(f => [f.cesta, f.id]));
    return a.candidates.map(c => {
      const seg = timelineFor(c, a.timeline, fileOf);
      const penalty = seg?.problem ? 15 : 0;
      return { c, seg, combined: c.score_local + (seg ? (seg.zajimavost - 5) * 4 : 0) - penalty };
    });
  }).sort((x, y) => y.combined - x.combined).slice(0, 10);

  const toHook = (p: (typeof pool)[number], extra: Partial<ReelHook>): ReelHook => ({
    video: p.c.video, proxy: p.c.proxy, start_sec: p.c.start_sec, end_sec: p.c.end_sec, t_abs: p.c.t_abs,
    clip: p.c.clip, score: Math.round(p.combined), score_local: p.c.score_local,
    reason: p.c.reason_local, text: null, source: 'local', zaznam_id: p.c.zaznam_id, co: p.seg?.co ?? null, ...extra,
  });

  let note: string | null = null;
  if (await geminiVideoEnabled()) {
    try {
      const { model, rows: ranked } = await geminiRank(pool.map(p => p.c), watch);
      const top = ranked.sort((a, b) => b.skore - a.skore).slice(0, 3);
      return {
        source: 'gemini',
        note: model !== RANK_MODEL ? `Hodnotil ${model} (silnější model má vyčerpaný denní limit free tieru).` : null,
        hooks: top.map(r => toHook(pool.find(p => p.c === r.c)!, { score: r.skore, reason: r.proc || r.c.reason_local, text: r.text, source: 'gemini' })),
      };
    } catch (err) {
      note = `Gemini hodnocení selhalo (${(err instanceof Error ? err.message : String(err)).slice(0, 160)}) — vybráno podle lokální analýzy.`;
      console.warn('[HOOKS]', note);
    }
  } else {
    note = 'Vybráno lokální analýzou (pohyb, klapnutí, ostrost). AI hodnocení je v Nastavení vypnuté.';
  }
  return { source: 'local', note, hooks: pool.slice(0, 3).map(p => toHook(p, {})) };
}
