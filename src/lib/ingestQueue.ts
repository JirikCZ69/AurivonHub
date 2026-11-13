/**
 * Fronta přípravy nahraných souborů (jeden soubor najednou — převod HDR a proxy vytíží CPU/GPU).
 * Spouští se po dokončení nahrávání (kickIngest) a při startu serveru. Pád serveru během přípravy
 * vrátí startovní úklid na UPLOADED a soubor se připraví znovu.
 */
import path from 'path';
import fsp from 'fs/promises';
import { execFile, execFileSync, type ChildProcess } from 'child_process';
import prisma from '@/lib/prisma';
import { finalizeRecordingIfDone, cleanupStaleUploads, adoptLegacyMarkers } from '@/lib/recordings';
import { orderEventEmitter } from '@/lib/orderEvents';

const PIPELINE_DIR = ['C:', 'Aurivon', 'pipeline'].join(path.sep);
const PREPARE = path.join(PIPELINE_DIR, 'ingest', 'prepare_file.py');
const PREPARE_TIMEOUT_MS = 4 * 3600_000; // 1,5 h 4K materiálu na CPU

const g = globalThis as unknown as {
  __aurivonIngest?: { running: boolean; again: boolean };
  __aurivonIngestChild?: { fileId: number; child: ChildProcess; done: Promise<void> };
};

interface PrepareResult {
  duration_sec: number; width: number; height: number; fps: number; vfr: boolean; hdr: boolean;
  codec: string; recorded_at: string | null; proxy_path: string; chirps_sec: number[];
}

function runPrepare(fileId: number, input: string, proxyOut: string): Promise<PrepareResult> {
  let settle: () => void = () => {};
  const done = new Promise<void>(r => { settle = r; });
  const p = new Promise<PrepareResult>((resolve, reject) => {
    const child = execFile('python', [PREPARE, '--input', input, '--proxy-out', proxyOut], {
      cwd: PIPELINE_DIR, timeout: PREPARE_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true, encoding: 'utf-8',
      // Pod službou Windows by Python psal v cp1252 a na české hlášce („ř“) spadl.
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    }, (err, stdout, stderr) => {
      settle();
      const line = stdout.trim().split(/\r?\n/).pop() || '';
      let parsed: (PrepareResult & { error?: string }) | null = null;
      try { parsed = JSON.parse(line); } catch { /* ne-JSON */ }
      if (parsed?.error) return reject(new Error(parsed.error));
      if (err) return reject(new Error(`${err.message}\n${stderr.slice(-1500)}`.trim()));
      if (!parsed) return reject(new Error(`prepare_file.py nevrátil JSON: ${stdout.slice(-500)}`));
      resolve(parsed);
    });
    g.__aurivonIngestChild = { fileId, child, done };
  });
  return p.finally(() => { if (g.__aurivonIngestChild?.fileId === fileId) g.__aurivonIngestChild = undefined; });
}

/**
 * Smazání videa během přípravy: ukončí Python i jeho FFmpeg (celý strom procesů — jinak by FFmpeg
 * dál držel soubor otevřený a Windows by ho nedovolil smazat). Počká, až proces skončí.
 */
export async function cancelIngest(fileId: number) {
  const run = g.__aurivonIngestChild;
  if (!run || run.fileId !== fileId || !run.child.pid) return;
  console.log(`[INGEST] Ruším přípravu souboru #${fileId} (smazán).`);
  try {
    execFileSync('taskkill', ['/pid', String(run.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } catch { /* už neběží */ }
  await Promise.race([run.done, new Promise(r => setTimeout(r, 10_000))]);
}

async function processNext(): Promise<boolean> {
  const f = await prisma.zaznamSoubor.findFirst({ where: { stav: 'UPLOADED' }, orderBy: { id: 'asc' } });
  if (!f) return false;
  // Atomický zámek (UPLOADED → PROCESSING).
  const lock = await prisma.zaznamSoubor.updateMany({ where: { id: f.id, stav: 'UPLOADED' }, data: { stav: 'PROCESSING', chyba: null } });
  if (lock.count === 0) return true;
  await prisma.zaznam.update({ where: { id: f.zaznam_id }, data: { stav: 'PROCESSING' } }).catch(() => {});

  const proxyDir = path.join(path.dirname(path.dirname(f.cesta)), 'proxy');
  await fsp.mkdir(proxyDir, { recursive: true });
  const proxyOut = path.join(proxyDir, `${path.parse(f.cesta).name}_proxy.mp4`);
  const started = Date.now();
  console.log(`[INGEST] Připravuji ${f.nazev} (#${f.id})…`);
  try {
    const r = await runPrepare(f.id, f.cesta, proxyOut);
    await prisma.zaznamSoubor.updateMany({
      where: { id: f.id },
      data: {
        stav: 'READY', trvani_s: r.duration_sec, sirka: r.width, vyska: r.height, fps: r.fps, vfr: r.vfr, hdr: r.hdr,
        kodek: r.codec, natoceno: r.recorded_at ? new Date(r.recorded_at) : null, proxy_cesta: r.proxy_path,
        chirpy_json: JSON.stringify(r.chirps_sec),
      },
    });
    console.log(`[INGEST] ${f.nazev}: hotovo za ${Math.round((Date.now() - started) / 1000)} s, pípnutí ${r.chirps_sec.length}, HDR ${r.hdr}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[INGEST] ${f.nazev} selhal:`, msg);
    // Smazané video (zrušená příprava) už v DB není — nic nezapisovat.
    await prisma.zaznamSoubor.updateMany({ where: { id: f.id }, data: { stav: 'FAILED', chyba: msg.slice(0, 2000) } });
  }
  await finalizeRecordingIfDone(f.zaznam_id).catch(err => console.error('[INGEST] finalize:', err));
  orderEventEmitter.emit('order_event', { type: 'INGEST_PROGRESS', fileId: f.id, timestamp: new Date().toISOString() });
  return true;
}

async function processAnalysis(): Promise<boolean> {
  const { nextSessionToAnalyze, analyzeSession } = await import('@/lib/videoAI');
  const next = await nextSessionToAnalyze();
  if (!next) return false;
  await analyzeSession(next.id, { onlyGemini: next.onlyGemini });
  return true;
}

/** Spustí zpracování fronty, pokud už neběží (jinak si poznamená, že má projít frontu znovu). */
export function kickIngest() {
  const state = (g.__aurivonIngest ??= { running: false, again: false });
  if (state.running) { state.again = true; return; }
  state.running = true;
  (async () => {
    try {
      do {
        state.again = false;
        while (await processNext()) { /* další soubor */ }
        // Až je všechno připravené: hledání hooků (fáze 2) — lokálně, případně popis od Gemini.
        while (!state.again && await processAnalysis()) { /* další natáčení */ }
      } while (state.again);
    } catch (err) {
      console.error('[INGEST] Fronta:', err);
    } finally {
      state.running = false;
    }
  })();
}

/** Start serveru: přerušené přípravy zpět do fronty, úklid opuštěných nahrávání, rozjet frontu. */
export async function startIngest() {
  const reset = await prisma.zaznamSoubor.updateMany({ where: { stav: 'PROCESSING' }, data: { stav: 'UPLOADED' } });
  if (reset.count) console.log(`[INGEST] ${reset.count} přerušených příprav vráceno do fronty.`);
  await prisma.zaznam.updateMany({ where: { analyza_stav: 'RUNNING' }, data: { analyza_stav: null } });
  await cleanupStaleUploads().catch(err => console.error('[INGEST] úklid:', err));
  await adoptLegacyMarkers().catch(err => console.error('[INGEST] převod starých značek:', err));
  kickIngest();
}
