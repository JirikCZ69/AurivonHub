'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Circle, FlaskConical, Loader2, Play, RefreshCw, Square, Trash2 } from 'lucide-react';
import { ScopeView } from './ScopeView';
import { fmt, fmtSigned, tgApi, type TgRecording, type TgRecordingResult, type TgScope, type TgStatus } from './types';

type Analysis = { file: string; result: TgRecordingResult | null; scope: TgScope | null };
/** Jádro k nahrávce přidá až 10 s z paměti před startem a skončí po `maxSeconds` + těchto 10 s. */
const PREROLL_S = 10;

const when = (v: string | number | null) => {
  if (v == null) return '';
  const d = typeof v === 'number' ? new Date(v < 1e12 ? v * 1000 : v) : new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
};

/** Nahrávky zvuku hodinek: nahrát 30/60 s k zakázce, přehrát, znovu vyhodnotit, smazat. */
export function RecordingsPanel({ orderId, status, online, ensureListening, refreshStatus, liftAngle, bph }: {
  orderId: number | null;
  status: TgStatus | null;
  online: boolean;
  ensureListening: () => Promise<boolean>;
  refreshStatus: () => Promise<TgStatus | null>;
  liftAngle: number | null;
  bph: TgStatus['settings']['bph'];
}) {
  const [list, setList] = useState<TgRecording[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [playing, setPlaying] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const recording = status?.recording ?? null;
  const isRecording = !!recording;
  const later = useRef<ReturnType<typeof setTimeout>[]>([]);

  const load = useCallback(async () => {
    try { setList(await tgApi<TgRecording[]>('recordings')); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Nahrávky nejdou načíst'); }
  }, []);

  useEffect(() => {
    if (!online) return;
    const t = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(t);
  }, [online, load]);

  // Jádro ukládá WAV a vyhodnocení na pozadí (pár sekund) → seznam načíst hned i ještě dvakrát později.
  const loadSoon = useCallback(() => {
    void load();
    for (const ms of [2500, 8000]) later.current.push(setTimeout(() => { void load(); }, ms));
  }, [load]);
  useEffect(() => () => { for (const t of later.current) clearTimeout(t); }, []);

  // Během nahrávání: stav každou sekundu; po skončení obnovit seznam.
  useEffect(() => {
    if (!isRecording) return;
    const t = setInterval(async () => {
      const s = await refreshStatus();
      if (s && !s.recording) loadSoon();
    }, 1000);
    return () => clearInterval(t);
  }, [isRecording, refreshStatus, loadSoon]);

  const record = async (seconds: number) => {
    setError(''); setBusy('rec');
    try {
      if (!(await ensureListening())) return;
      await tgApi('record/start', 'POST', { orderId, seconds });
      await refreshStatus();
    } catch (e) { setError(e instanceof Error ? e.message : 'Nahrávání nešlo spustit'); }
    finally { setBusy(''); }
  };
  const stop = async () => {
    setBusy('rec');
    try { await tgApi('record/stop', 'POST'); await refreshStatus(); loadSoon(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Nahrávání nešlo zastavit'); }
    finally { setBusy(''); }
  };
  const analyze = async (file: string) => {
    setBusy(`a:${file}`); setError('');
    try {
      const r = await tgApi<{ result: Analysis['result']; scope: TgScope | null }>(`recordings/${encodeURIComponent(file)}/analyze`, 'POST', { ...(liftAngle != null ? { liftAngle } : {}), bph });
      setAnalysis({ file, result: r.result ?? null, scope: r.scope ?? null });
    } catch (e) { setError(e instanceof Error ? e.message : 'Vyhodnocení selhalo'); }
    finally { setBusy(''); }
  };
  const remove = async (file: string) => {
    if (!window.confirm(`Smazat nahrávku ${file}? Nejde to vrátit.`)) return;
    setBusy(`d:${file}`);
    try {
      await tgApi(`recordings/${encodeURIComponent(file)}`, 'DELETE');
      if (playing === file) setPlaying(null);
      if (analysis?.file === file) setAnalysis(null);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Smazání selhalo'); }
    finally { setBusy(''); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {recording ? (
          <>
            <span className="flex items-center gap-2 text-[11px] font-mono text-red-400" role="status">
              <Circle className="w-3 h-3 fill-red-500 text-red-500 animate-pulse" aria-hidden /> nahrávám {fmt(recording.seconds, 0)} / {fmt(recording.maxSeconds + PREROLL_S, 0)} s
            </span>
            <button type="button" onClick={stop} disabled={busy === 'rec'} className="h-7 px-2.5 text-[9.5px] uppercase tracking-widest border border-red-500/50 text-red-400 flex items-center gap-1.5">
              <Square className="w-3 h-3" aria-hidden /> Zastavit
            </button>
          </>
        ) : (
          [30, 60].map(s => (
            <button key={s} type="button" disabled={!online || busy === 'rec'} onClick={() => record(s)}
              className="h-7 px-2.5 text-[9.5px] uppercase tracking-widest border border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)] flex items-center gap-1.5 disabled:opacity-40">
              <Circle className="w-3 h-3 text-red-500" aria-hidden /> Nahrát {s} s
            </button>
          ))
        )}
        <span className="text-[10px] text-[var(--text-faint)]">{orderId ? `k zakázce #${orderId}` : 'bez zakázky'}</span>
        <button type="button" onClick={load} disabled={!online} aria-label="Obnovit seznam nahrávek" className="ml-auto h-7 w-7 flex items-center justify-center text-[var(--text-faint)] hover:text-[var(--text-main)] disabled:opacity-40">
          <RefreshCw className="w-3.5 h-3.5" aria-hidden />
        </button>
      </div>
      {error ? <p className="text-[11px] text-red-400">{error}</p> : null}

      {list === null ? <p className="text-[11px] text-[var(--text-faint)]">{online ? 'Načítám…' : 'Nahrávky jsou dostupné, když běží měřicí jádro.'}</p>
        : list.length === 0 ? <p className="text-[11px] text-[var(--text-faint)]">Zatím žádné nahrávky.</p> : (
          <ul className="divide-y divide-[var(--border-color)] border-y border-[var(--border-color)] max-h-72 overflow-y-auto no-scrollbar">
            {list.map(r => (
              <li key={r.file} className="py-2">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] font-mono text-[var(--text-main)] truncate" title={r.file}>{r.file}</p>
                    <p className="text-[10px] text-[var(--text-faint)]">
                      {when(r.createdAt)} · {fmt(r.seconds, 0)} s{r.orderId ? ` · #${r.orderId}` : ''}{r.bph ? ` · ${r.bph} BPH` : ''}
                      {r.result ? <> · <span className="font-mono text-[var(--text-muted)]">{fmtSigned(r.result.rate, 1)} s/d · {fmt(r.result.amplitude, 0)}° · {fmt(r.result.beatError, 1)} ms</span></> : null}
                    </p>
                  </div>
                  <button type="button" onClick={() => setPlaying(p => (p === r.file ? null : r.file))} aria-pressed={playing === r.file} aria-label={`Přehrát ${r.file}`} title="Přehrát"
                    className={`h-7 w-7 flex items-center justify-center ${playing === r.file ? 'text-blue-400' : 'text-[var(--text-faint)] hover:text-[var(--text-main)]'}`}><Play className="w-3.5 h-3.5" aria-hidden /></button>
                  <button type="button" onClick={() => analyze(r.file)} disabled={!!busy} aria-label={`Vyhodnotit ${r.file}`} title="Analyzovat"
                    className="h-7 w-7 flex items-center justify-center text-[var(--text-faint)] hover:text-[var(--text-main)] disabled:opacity-40">
                    {busy === `a:${r.file}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <FlaskConical className="w-3.5 h-3.5" aria-hidden />}
                  </button>
                  <button type="button" onClick={() => remove(r.file)} disabled={!!busy} aria-label={`Smazat ${r.file}`} title="Smazat"
                    className="h-7 w-7 flex items-center justify-center text-[var(--text-faint)] hover:text-red-400 disabled:opacity-40"><Trash2 className="w-3.5 h-3.5" aria-hidden /></button>
                </div>
                {playing === r.file ? <audio controls autoPlay preload="none" src={`/api/tg/engine/recordings/${encodeURIComponent(r.file)}`} className="w-full h-8 mt-1.5" /> : null}
              </li>
            ))}
          </ul>
        )}

      {analysis ? (
        <div className="border border-[var(--border-color)] bg-[var(--bg-main)] p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] uppercase tracking-widest text-[var(--text-faint)] truncate">Analýza · {analysis.file}</p>
            <button type="button" onClick={() => setAnalysis(null)} className="text-[9.5px] uppercase tracking-widest text-[var(--text-faint)] hover:text-[var(--text-main)]">Zavřít</button>
          </div>
          {analysis.result ? (
            <p className="font-mono text-[12px] text-[var(--text-main)]">
              {fmtSigned(analysis.result.rate, 1)} s/d · {fmt(analysis.result.amplitude, 0)}° · {fmt(analysis.result.beatError, 1)} ms
              {analysis.result.beats != null ? ` · ${analysis.result.beats} úderů` : ''}{analysis.result.quality != null ? ` · kvalita ${fmt(analysis.result.quality, 0)} %` : ''}
            </p>
          ) : <p className="text-[11px] text-[var(--text-faint)]">Z nahrávky nejde nic změřit.</p>}
          {analysis.result?.note ? <p className="text-[11px] text-amber-500 dark:text-amber-400">{analysis.result.note}</p> : null}
          {analysis.scope ? (
            <div className="h-48"><ScopeView overlay staticScope={analysis.scope} label={`Osciloskop nahrávky ${analysis.file}`} /></div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
