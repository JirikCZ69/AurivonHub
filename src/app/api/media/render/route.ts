import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { orderEventEmitter, recordOrderEvent } from '@/lib/orderEvents';
import { orderFolder, orderSlug } from '@/lib/workspace';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { geminiVideoEnabled, pickReelHooks, type ReelHook, type TimelineSegment } from '@/lib/videoAI';
import { DEFAULT_REEL_SECONDS, normalizePhase, phaseFromText, phaseInSession } from '@/lib/servicePhases';
import { getReelDefaults, tuningFor } from '@/lib/reelLearning';
import { withCustomerTexts } from '@/lib/customerTexts';

const execFileAsync = promisify(execFile);
const CUTTER = 'C:\\Aurivon\\pipeline\\video_cutter.py';

type ExecError = Error & { stdout?: string; stderr?: string; killed?: boolean };

/**
 * Spustí Python střihač (video_cutter.py) pro podklad nebo zakázku.
 * Body: { assetId? , orderId?, recordingIds?: number[], hookIndex = 0, targetSeconds = 55, material?, template?, ending? }
 * targetSeconds = délka příběhu bez úvodního záběru a závěrečné karty (55 s → reel ~60 s).
 * ending = konec reelu: 'card' (závěrečná karta) | 'loop' (konec plynule navazuje na začátek).
 * recordingIds = která natáčení se stříhají (jedno = reel z demontáže, víc = demontáž + čištění…,
 * všechna = celý servis). Bez nich: natáčení podkladu, jinak nejnovější připravené.
 * Výběr jiného hooku = nový render s --hook-index (žádné předstírané „rehook za 0,05 s").
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Tělo požadavku není platný JSON' }, { status: 400 });

  const hookIndex = Number(body.hookIndex ?? 0);
  if (body.template !== undefined && !['servis', 'asmr'].includes(body.template)) {
    return NextResponse.json({ error: 'Šablona musí být servis nebo asmr' }, { status: 400 });
  }
  if (body.ending !== undefined && !['card', 'loop'].includes(body.ending)) {
    return NextResponse.json({ error: 'Konec musí být card nebo loop' }, { status: 400 });
  }
  // Bez délky v požadavku se drží délka posledního střihu (asset.delka_s), jinak výchozí ~60 s.
  const requestedSeconds = body.targetSeconds !== undefined ? Number(body.targetSeconds) : null;
  if (!Number.isInteger(hookIndex) || hookIndex < 0 || hookIndex > 4) {
    return NextResponse.json({ error: 'hookIndex musí být 0–4' }, { status: 400 });
  }
  if (requestedSeconds !== null && (!Number.isFinite(requestedSeconds) || requestedSeconds < 10 || requestedSeconds > 180)) {
    return NextResponse.json({ error: 'targetSeconds musí být 10–180' }, { status: 400 });
  }
  const texts = body.texts !== undefined ? parseReelTexts(body.texts) : undefined;
  if (texts === null) return NextResponse.json({ error: 'Neplatné texty ve videu' }, { status: 400 });

  let assetId: number;
  try {
    if (body.assetId) {
      const asset = await prisma.marketingAsset.findUnique({ where: { id: Number(body.assetId) } });
      if (!asset) return NextResponse.json({ error: 'Marketingový podklad nebyl nalezen' }, { status: 404 });
      assetId = asset.id;
      // Podklad bez natáčení (starší / vytvořený v Návrzích) → nejnovější připravené natáčení zakázky.
      if (!asset.natoceni_json && !asset.zaznam_id) {
        const z = await defaultRecording(asset.zakazka_id);
        if (z) await prisma.marketingAsset.update({ where: { id: asset.id }, data: { zaznam_id: z, natoceni_json: JSON.stringify([z]) } });
      }
    } else if (body.orderId) {
      const orderId = Number(body.orderId);
      const zakazka = await prisma.zakazka.findUnique({ where: { id: orderId }, select: { id: true } });
      if (!zakazka) return NextResponse.json({ error: `Zakázka #${orderId} nebyla nalezena` }, { status: 404 });
      const requested: number[] = Array.isArray(body.recordingIds) ? body.recordingIds.map(Number)
        : body.recordingId ? [Number(body.recordingId)] : [];
      let ids: number[] = [];
      if (requested.length) {
        if (requested.length > 20 || requested.some(n => !Number.isInteger(n) || n <= 0 || n >= 2 ** 31)) {
          return NextResponse.json({ error: 'Neplatný výběr natáčení' }, { status: 400 });
        }
        const found = await prisma.zaznam.findMany({ where: { id: { in: requested }, zakazka_id: orderId }, select: { id: true } });
        if (found.length !== new Set(requested).size) {
          return NextResponse.json({ error: 'Některé vybrané natáčení u této zakázky neexistuje' }, { status: 404 });
        }
        ids = found.map(z => z.id).sort((a, b) => a - b);
      } else {
        const z = await defaultRecording(orderId);
        if (z) ids = [z];
      }
      const key = ids.length ? JSON.stringify(ids) : null;
      // Jeden rozpracovaný reel na každou kombinaci natáčení: nový render ho přepíše, jiný výběr = jiný reel.
      const candidates = await prisma.marketingAsset.findMany({
        where: { zakazka_id: orderId, typ: 'REEL', stav: { notIn: ['PUBLISHED', 'PUBLISHING', 'SCHEDULED'] } },
        orderBy: { id: 'desc' },
      });
      const existing = candidates.find(a => (a.natoceni_json ?? (a.zaznam_id ? JSON.stringify([a.zaznam_id]) : null)) === key);
      if (existing?.stav === 'PROCESSING') {
        return NextResponse.json({ error: `Reel #${existing.id} z tohoto výběru se právě stříhá.` }, { status: 409 });
      }
      // Popisek schválený v okně „Vytvořit reel" jde k reelu hned (karta ho ukáže už během střihu).
      const caption = typeof body.caption === 'string' && body.caption.trim() ? body.caption.trim().slice(0, 2200) : null;
      const hashtags = typeof body.hashtags === 'string' ? body.hashtags.trim().slice(0, 500) : null;
      const data = {
        zaznam_id: ids.length === 1 ? ids[0] : null, natoceni_json: key,
        ...(caption ? { titulek: caption, ...(hashtags !== null ? { hashtagy: hashtags } : {}) } : {}),
      };
      assetId = existing
        ? (await prisma.marketingAsset.update({ where: { id: existing.id }, data })).id
        : (await prisma.marketingAsset.create({
          data: { zakazka_id: orderId, ...data, faze: 'SERVIS', typ: 'REEL', stav: 'PENDING', hook_index: hookIndex },
        })).id;
    } else {
      return NextResponse.json({ error: 'assetId nebo orderId je povinný parametr' }, { status: 400 });
    }
  } catch (err) {
    console.error('[Render] Příprava selhala:', err);
    return NextResponse.json({ error: 'Příprava renderu selhala' }, { status: 500 });
  }

  // Zámek: jeden render na podklad. Podmíněný update je atomický i při dvojkliku.
  // Texty ve videu z editoru v Návrzích se ukládají spolu se zámkem (jedno tlačítko = uložit a přestříhat).
  const lock = await prisma.marketingAsset.updateMany({
    where: { id: assetId, stav: { notIn: ['PROCESSING', 'PUBLISHING', 'PUBLISHED', 'SCHEDULED'] } },
    data: { stav: 'PROCESSING', chyba_zprava: null, ...(texts !== undefined ? { texty_json: JSON.stringify(texts) } : {}) },
  });
  if (lock.count === 0) {
    return NextResponse.json({ error: 'Reel se právě stříhá, nebo je naplánovaný či publikovaný — ten už se nepřestříhává.' }, { status: 409 });
  }

  // Chyba hned po zamčení nesmí nechat reel navždy ve stavu „stříhá se".
  const prepared = await Promise.all([
    prisma.marketingAsset.findUniqueOrThrow({ where: { id: assetId }, include: { zakazka: true, zaznam: true } }),
    getReelDefaults(),
  ]).catch(async err => {
    console.error('[Render] Příprava selhala:', err);
    await prisma.marketingAsset.updateMany({ where: { id: assetId, stav: 'PROCESSING' }, data: { stav: 'FAILED', chyba_zprava: 'Příprava střihu selhala' } }).catch(() => {});
    return null;
  });
  if (!prepared) return NextResponse.json({ error: 'Příprava střihu selhala' }, { status: 500 });
  const [asset, learned] = prepared;
  // Texty opravené AI (diakritika, velká písmena) — viz lib/customerTexts.ts; bez nich originál.
  const z = withCustomerTexts(asset.zakazka);
  // Bez volby (tlačítka v Návrzích) se drží materiál posledního střihu, ne údaj ze zakázky.
  const material = String(body.material || asset.material || z.material_pouzdra || 'ocel');
  const template: 'servis' | 'asmr' = body.template ?? (asset.sablona === 'asmr' ? 'asmr' : 'servis');
  // Výchozí hodnoty střihu schválené v Hubu (samo-učení) — konec jen pro reel, který ho ještě nemá.
  const tuning = template === 'servis' ? tuningFor(learned) : null;
  const ending: 'card' | 'loop' = body.ending ?? (asset.zakonceni === 'loop' ? 'loop' : asset.zakonceni === 'card' ? 'card' : learned.ending);
  const targetSeconds = requestedSeconds ?? asset.delka_s ?? DEFAULT_REEL_SECONDS;
  const reelTexts = parseReelTexts(asset.texty_json ? safeJson(asset.texty_json) : {}) ?? {};
  // Složka pracoviště podle původního názvu (stabilní cesta).
  const slug = orderSlug(asset.zakazka.znacka, asset.zakazka.model);

  const emit = (progress: number, message: string) =>
    orderEventEmitter.emit('render_progress', { orderId: z.id, assetId, progress, message });

  emit(5, 'Spouštím střih…');
  console.log(`[Video Cutter] Order #${z.id}, asset #${assetId}, hook ${hookIndex}, ${targetSeconds}s, ${material}`);

  let storyFile: string | null = null;
  try {
    // Záznamy ze Studia: značky převedené na čas videa podle synchronizace (pípnutí/metadata).
    const recIds = reelRecordingIds(asset);
    const story = recIds.length ? await buildStoryActions(recIds) : [];
    let hooksInfo: StoredHooks | null = null;
    if (story.length) {
      // Fáze 2: 3 kandidáti na úvodní záběr (uložení u reelu; jiný výběr natáčení = nové hledání).
      const key = JSON.stringify(recIds);
      hooksInfo = storedHooks(asset.kandidati_json);
      if (!hooksInfo || hooksInfo.natoceni !== key || body.refreshHooks === true) {
        emit(8, 'Hledám nejlepší úvodní záběr…');
        const picked = await pickReelHooks(recIds);
        hooksInfo = { natoceni: key, ...picked, at: new Date().toISOString() };
        await prisma.marketingAsset.update({ where: { id: assetId }, data: { kandidati_json: JSON.stringify(hooksInfo) } });
      }
      const hook = hooksInfo.hooks[Math.min(hookIndex, hooksInfo.hooks.length - 1)];
      storyFile = path.join(os.tmpdir(), `aurivon_story_${assetId}_${Date.now()}.json`);
      await fs.writeFile(storyFile, JSON.stringify({
        actions: story,
        template,
        ending,
        ...(tuning ? { tuning } : {}),
        // Upravené texty od hodináře mají přednost; prázdný text = bez textu.
        watch: reelTexts.watch !== undefined ? (reelTexts.watch || null) : ([z.znacka, z.model].filter(Boolean).join(' ') || null),
        caption_overrides: reelTexts.captions ?? {},
        // Kapitoly ověřit podle snímků vybraných záběrů (Gemini) — jen se zapnutým přepínačem v Nastavení.
        verify_phases: await geminiVideoEnabled(),
        // text: jen návrh od Gemini (lokální důvod typu „ostrý obraz" do videa nepatří)
        ...(hook ? { hook: { video: hook.video, start_sec: hook.start_sec, end_sec: hook.end_sec,
          text: reelTexts.hook !== undefined ? (reelTexts.hook || null) : hook.source === 'gemini' ? hook.text : null,
          label: hook.text || hook.co || hook.reason } } : {}),
      }), 'utf-8');
      console.log(`[Video Cutter] Příběh ze Studia: ${story.length} značek`);
    }

    const { stdout } = await execFileAsync('python', [
      CUTTER,
      '--order-id', String(z.id),
      '--slug', slug,
      '--hook-index', String(hookIndex),
      '--case-material', material,
      '--target-seconds', String(targetSeconds),
      // Každé natáčení má vlastní soubor reelu — jinak by si dvě natáčení přepisovala video.
      ...(storyFile ? ['--story-json', storyFile, '--out', path.join(orderFolder(z, true)!, 'renders', `reel_natoceni${recIds.join('-')}_hook_${hookIndex}_9x16.mp4`)] : []),
    ], {
      cwd: 'C:\\Aurivon\\pipeline',
      timeout: 15 * 60_000,
      maxBuffer: 32 * 1024 * 1024, // FFmpeg je upovídaný; výchozí 1 MB by render shodil
      encoding: 'utf-8',
      windowsHide: true,
      // Pod službou Windows by Python psal v cp1252 a na české hlášce spadl.
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    });

    const jsonStart = stdout.indexOf('{');
    const jsonEnd = stdout.lastIndexOf('}');
    if (jsonStart === -1 || jsonEnd === -1) throw new Error('Střihač nevrátil výsledek (JSON).');
    const cutter = JSON.parse(stdout.slice(jsonStart, jsonEnd + 1));
    if (!cutter.video_path) throw new Error(cutter.error || 'Střihač nevrátil cestu k videu.');

    const updated = await prisma.marketingAsset.update({
      where: { id: assetId },
      data: {
        video_cesta: cutter.video_path,
        thumbnail_cesta: cutter.thumbnail_path ?? null,
        hook_index: hookIndex,
        // Hooky z fáze 2 zůstávají (střihač jen vrací ten použitý); starý režim bez Studia bere jeho kandidáty.
        kandidati_json: hooksInfo ? JSON.stringify(hooksInfo) : Array.isArray(cutter.hooks) ? JSON.stringify(cutter.hooks) : asset.kandidati_json,
        meta_media_id: null, // nové video = nový Meta kontejner
        sablona: story.length ? template : null,
        // co střihač skutečně udělal (smyčka se při nedostatku záznamu před úvodem vrátí na kartu)
        zakonceni: story.length ? (cutter.ending === 'loop' ? 'loop' : 'card') : null,
        material,
        delka_s: Math.round(targetSeconds),
        kontrola_json: cutter.qc ? JSON.stringify(cutter.qc) : null,
        // Parametry střihu pro samo-učení: co střihač skutečně udělal + s jakými výchozími hodnotami.
        parametry_json: story.length && cutter.params ? JSON.stringify({
          ...cutter.params, target_story_sec: Math.round(targetSeconds), hook_index: hookIndex, material,
          hook_source: hooksInfo?.source ?? null, tuning: tuning ?? null, source: 'render', at: new Date().toISOString(),
        }) : null,
        stav: 'READY_FOR_REVIEW',
      },
      include: { zakazka: true },
    });
    await recordOrderEvent(z.id, 'RENDER_COMPLETE', null, null, { assetId, hookIndex, cuts: cutter.cuts_count, durationSec: cutter.duration_sec });
    emit(100, 'Hotovo');

    return NextResponse.json({ success: true, asset: updated, cutter, videoUrl: `/api/media/video?assetId=${assetId}` });
  } catch (error) {
    const e = error as ExecError;
    // e.message = „Command failed: <příkaz>" + celé stderr → dlouhé logy střihače by traceback na konci uřízly.
    // Ukládá se první řádek a KONEC stderr (tam je příčina).
    const tail = (e.stderr || '').trim().slice(-1300);
    const message = e.killed ? 'Render překročil 15 minut a byl ukončen.' : `${e.message.split('\n')[0].slice(0, 200)}${tail ? `\n…${tail}` : ''}`;
    console.error('[Render Error]', message);
    await prisma.marketingAsset.update({ where: { id: assetId }, data: { stav: 'FAILED', chyba_zprava: `Render selhal: ${message}` } });
    await recordOrderEvent(z.id, 'RENDER_FAILED', null, null, { assetId, error: message.slice(0, 500) });
    emit(100, 'Render selhal');
    return NextResponse.json({ error: `Render selhal: ${message.split('\n')[0]}` }, { status: 500 });
  } finally {
    if (storyFile) await fs.rm(storyFile, { force: true }).catch(() => {});
  }
}

/** Texty ve videu upravené hodinářem (viz MarketingAsset.texty_json). null = neplatný vstup. */
type ReelTexts = { hook?: string; watch?: string; captions?: Record<string, string> };

function parseReelTexts(v: unknown): ReelTexts | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v === undefined ? {} : null;
  const o = v as Record<string, unknown>;
  const out: ReelTexts = {};
  const short = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : undefined);
  if (o.hook !== undefined) { const s = short(o.hook, 40); if (s === undefined) return null; out.hook = s; }
  if (o.watch !== undefined) { const s = short(o.watch, 40); if (s === undefined) return null; out.watch = s; }
  if (o.captions !== undefined) {
    if (!o.captions || typeof o.captions !== 'object' || Array.isArray(o.captions)) return null;
    const entries = Object.entries(o.captions as Record<string, unknown>).slice(0, 40);
    const caps: Record<string, string> = {};
    for (const [k, val] of entries) {
      const key = short(k, 200), s = short(val, 60);
      if (!key || s === undefined) return null;
      caps[key] = s;
    }
    out.captions = caps;
  }
  return out;
}

function safeJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return {}; }
}

type StoredHooks = { natoceni: string; hooks: ReelHook[]; source: 'gemini' | 'local'; note: string | null; at: string };

function storedHooks(json: string | null): StoredHooks | null {
  try {
    const v = json ? JSON.parse(json) : null;
    return v && !Array.isArray(v) && Array.isArray(v.hooks) && typeof v.natoceni === 'string' ? v : null;
  } catch { return null; }
}

/** Natáčení, ze kterých se reel stříhá (víc → natoceni_json, starší podklady → zaznam_id). */
function reelRecordingIds(a: { natoceni_json: string | null; zaznam_id: number | null }): number[] {
  try {
    const ids = a.natoceni_json ? JSON.parse(a.natoceni_json) : null;
    if (Array.isArray(ids) && ids.every(n => Number.isInteger(n))) return ids;
  } catch { /* poškozené → zaznam_id */ }
  return a.zaznam_id ? [a.zaznam_id] : [];
}

/** Nejnovější natáčení zakázky s připraveným videem. */
async function defaultRecording(orderId: number) {
  const z = await prisma.zaznam.findFirst({
    where: { zakazka_id: orderId, soubory: { some: { stav: 'READY' } } },
    orderBy: { id: 'desc' }, select: { id: true },
  });
  return z?.id ?? null;
}

/**
 * Značky jednoho natáčení jako akce v čase konkrétního videa. Bere jen hotové soubory se synchronizací
 * (t0_ms = čas PC v první snímek videa); značka patří do souboru, do jehož délky spadá její začátek.
 */
async function buildStoryActions(zaznamIds: number[]) {
  // Popis videa od Gemini (fáze 2) → kapitola servisu (krátký titulek) a problémy v obraze u každé akce.
  const analyses = await prisma.zaznam.findMany({ where: { id: { in: zaznamIds } }, select: { id: true, nazev: true, analyza_json: true } });
  // Bez popisu od Gemini: kapitola z názvu natáčení, který zadal hodinář („Olejování", „Montáž", „Regulace").
  const namePhase = new Map(analyses.map(a => [a.id, normalizePhase(a.nazev) ?? phaseFromText(a.nazev)]));
  const timeline: TimelineSegment[] =
    analyses.flatMap(a => { try { return JSON.parse(a.analyza_json || '{}').timeline ?? []; } catch { return []; } });
  const [files, marks] = await Promise.all([
    prisma.zaznamSoubor.findMany({
      where: { stav: 'READY', t0_ms: { not: null }, trvani_s: { not: null }, zaznam_id: { in: zaznamIds } },
      orderBy: { t0_ms: 'asc' },
    }),
    // Čas značek = hodiny PC → seřazení napříč natáčeními je skutečný postup práce.
    prisma.studioZnacka.findMany({ where: { zaznam_id: { in: zaznamIds } }, orderBy: { start_ms: 'asc' } }),
  ]);
  const actions: {
    video: string; proxy: string | null; start_sec: number; end_sec: number; note: string | null; t_abs: number;
    phase: string | null; ai_problem: string | null; ai_interest: number | null; session: string | null;
  }[] = [];
  const sessionName = new Map(analyses.map(a => [a.id, a.nazev?.trim() || null]));
  for (const m of marks) {
    // Značka patří jen k videu svého natáčení.
    const f = files.find(f => f.zaznam_id === m.zaznam_id && m.start_ms >= f.t0_ms! && m.start_ms < f.t0_ms! + f.trvani_s! * 1000);
    if (!f) continue;
    const start = (m.start_ms - f.t0_ms!) / 1000;
    const end = Math.min(f.trvani_s!, ((m.konec_ms ?? m.start_ms) - f.t0_ms!) / 1000);
    // Úsek popisu, který akci překrývá nejvíc (ne nejzajímavější — fáze má odpovídat tomu, co je v záběru).
    const overlap = (s: TimelineSegment) => Math.min(Math.max(end, start + 0.5), s.end_sec) - Math.max(start, s.start_sec);
    const seg = timeline.filter(s => s.file_id === f.id && overlap(s) > 0).sort((a, b) => overlap(b) - overlap(a))[0];
    actions.push({
      video: f.cesta, proxy: f.proxy_cesta, start_sec: +start.toFixed(3), end_sec: +end.toFixed(3), note: m.poznamka, t_abs: m.start_ms,
      phase: phaseInSession(seg ? (normalizePhase(seg.faze) ?? phaseFromText(seg.co)) : null, namePhase.get(f.zaznam_id) ?? null),
      ai_problem: seg?.problem ?? null,
      ai_interest: seg ? seg.zajimavost : null,
      session: sessionName.get(f.zaznam_id) ?? null,
    });
  }

  // Krátký klip bez jediné značky (záběr hotových hodinek natočený po práci, detail…) → celý jako akce.
  // Dlouhé video bez značek se nebere — bez značky nevíme, kde je akce.
  const lastMark = marks.length ? marks[marks.length - 1].start_ms : -Infinity;
  for (const f of files) {
    if (f.trvani_s! > SHORT_CLIP_SEC) continue;
    const t0 = f.t0_ms!, t1 = f.t0_ms! + f.trvani_s! * 1000;
    if (marks.some(m => m.zaznam_id === f.zaznam_id && m.start_ms >= t0 && m.start_ms < t1)) continue;
    const seg = timeline.filter(s => s.file_id === f.id).sort((a, b) => (b.end_sec - b.start_sec) - (a.end_sec - a.start_sec))[0];
    // Poslední záběr po celé práci = hotové hodinky (tak se natáčí); popis od Gemini má přednost.
    const phase = seg ? (normalizePhase(seg.faze) ?? phaseFromText(seg.co)) : null;
    actions.push({
      video: f.cesta, proxy: f.proxy_cesta, start_sec: 0, end_sec: +f.trvani_s!.toFixed(3), note: null, t_abs: t0,
      phase: phase ?? (t0 > lastMark ? 'Hotové hodinky' : null),
      ai_problem: seg?.problem ?? null,
      ai_interest: seg ? seg.zajimavost : null,
      session: sessionName.get(f.zaznam_id) ?? null,
    });
  }
  return actions.sort((a, b) => a.t_abs - b.t_abs);
}

/** Klip bez značky do takové délky se vezme celý (delší video bez značek do příběhu nepatří). */
const SHORT_CLIP_SEC = 15;
