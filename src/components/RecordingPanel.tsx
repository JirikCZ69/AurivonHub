'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, CheckCircle2, Clapperboard, Loader2, Pencil, Scissors, Trash2, UploadCloud } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { DEFAULT_REEL_SECONDS } from '@/lib/servicePhases';

interface FileRow {
  id: number; nazev: string; stav: string; chyba: string | null; velikost: number; prijato: number;
  trvani_s: number | null; sirka: number | null; vyska: number | null; fps: number | null; vfr: boolean; hdr: boolean;
  sync_metoda: string | null; chirpu: number | null;
}
interface Recording {
  id: number; nazev: string | null; label: string; stav: string; chyba: string | null; vytvoreno: string;
  totalSec: number; znacek: number; reel: { id: number; stav: string } | null; soubory: FileRow[];
  analyza: { stav: string | null; kandidatu: number; useku: number; gemini: 'off' | 'ok' | 'failed'; chyba: string | null };
}

const STAV: Record<string, { label: string; cls: string }> = {
  CEKA_NA_VIDEO: { label: 'Čeká na video', cls: 'text-[var(--text-muted)] border-[var(--border-color)]' },
  UPLOADING: { label: 'Nahrává se', cls: 'text-blue-400 border-blue-500/30 bg-blue-500/10' },
  UPLOADED: { label: 'Ve frontě', cls: 'text-[var(--text-muted)] border-[var(--border-color)]' },
  PROCESSING: { label: 'Připravuje se', cls: 'text-amber-500 border-amber-500/30 bg-amber-500/10' },
  READY: { label: 'Připraveno', cls: 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10' },
  FAILED: { label: 'Chyba', cls: 'text-red-400 border-red-500/30 bg-red-500/10' },
};

const REEL_STAV: Record<string, string> = {
  PENDING: 'čeká na střih', PROCESSING: 'stříhá se', READY_FOR_REVIEW: 'ke schválení', APPROVED: 'schválený',
  REJECTED: 'odmítnutý', PUBLISHING: 'publikuje se', PUBLISHED: 'publikovaný', FAILED: 'střih selhal',
};

const dur = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.round(s % 60);
  return h ? `${h} h ${m} min` : m ? `${m} min ${sec} s` : `${sec} s`;
};

const btn = 'h-7 px-2 border text-[9.5px] uppercase tracking-widest rounded-sm flex items-center gap-1 touch-manipulation disabled:opacity-50';

/** Natáčení zakázky (každé spuštění Studia zvlášť): videa, příprava, spárování, mazání, střih reelu. */
export function RecordingPanel({ orderId }: { orderId: number }) {
  const [data, setData] = useState<{ markerCount: number; recordings: Recording[] } | null>(null);
  const [armed, setArmed] = useState<string | null>(null);      // „rec:5" / „file:10" — druhý klik maže
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: number; value: string } | null>(null);
  const [rendering, setRendering] = useState<number | null>(null);
  const [renderMsg, setRenderMsg] = useState<{ id: number; ok: boolean; text: string } | null>(null);

  const load = useCallback(() => {
    fetch(`/api/recordings?orderId=${orderId}`).then(r => (r.ok ? r.json() : null)).then(d => d && setData(d)).catch(() => {});
  }, [orderId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 10_000); // příprava běží na pozadí — stav se obnovuje sám
    return () => clearInterval(t);
  }, [load]);

  // Potvrzení smazání vyprší, ať omylem nezůstane „nabité".
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), 4000);
    return () => clearTimeout(t);
  }, [armed]);

  const call = async (key: string, url: string, init: RequestInit) => {
    setBusy(key);
    setError(null);
    try {
      const r = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json' } });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      return d;
    } catch (err) {
      setError((err as Error).message);
      return null;
    } finally {
      setBusy(null);
      setArmed(null);
      load();
    }
  };

  const remove = (key: string, url: string) => {
    if (armed !== key) { setArmed(key); return; }
    void call(key, url, { method: 'DELETE' });
  };

  const saveName = async () => {
    if (!renaming) return;
    await call(`name:${renaming.id}`, `/api/recordings/${renaming.id}`, { method: 'PATCH', body: JSON.stringify({ nazev: renaming.value }) });
    setRenaming(null);
  };

  /** id = natáčení (jeden reel) nebo 0 = celý servis ze všech připravených natáčení. */
  const render = async (id: number, recordingIds: number[], targetSeconds: number) => {
    setRendering(id);
    setRenderMsg(null);
    const d = await call(`render:${id}`, '/api/media/render', {
      method: 'POST', body: JSON.stringify({ orderId, recordingIds, targetSeconds }),
    });
    setRendering(null);
    setRenderMsg(d
      ? { id, ok: true, text: `Reel hotový (${d.cutter?.duration_sec ?? '?'} s) — čeká v IG Návrzích na schválení.` }
      : { id, ok: false, text: 'Střih selhal — důvod je výš.' });
  };

  const recs = data?.recordings ?? [];
  const cuttable = recs.filter(r => r.znacek > 0 && r.soubory.some(f => f.stav === 'READY'));

  return (
    <Card className="space-y-3 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[10.5px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-2">
          <Clapperboard className="w-4 h-4 text-blue-400" aria-hidden /> Natáčení{recs.length > 1 ? ` (${recs.length})` : ''}
        </h3>
        <Link href={`/drop?orderId=${orderId}`} className="text-[9.5px] uppercase tracking-widest text-blue-400 hover:underline flex items-center gap-1">
          <UploadCloud className="w-3.5 h-3.5" aria-hidden /> Nahrát video
        </Link>
      </div>

      {error && <p className="text-[11px] text-red-400 break-words">{error}</p>}

      {cuttable.length > 1 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border border-blue-500/30 bg-blue-500/5 p-2.5">
          <p className="text-[10.5px] text-[var(--text-muted)]">
            Celý servis: {[...cuttable].reverse().map(r => r.nazev ?? r.label).join(' → ')} v jednom reelu (90 s).
            Jiný výběr natáčení se nastaví ve střižně Studia.
          </p>
          <button
            type="button"
            disabled={busy !== null || rendering !== null}
            onClick={() => render(0, cuttable.map(r => r.id), 90)}
            className={`${btn} self-start sm:self-auto flex-shrink-0 border-blue-500/40 text-blue-400 hover:bg-blue-500/10`}
          >
            {rendering === 0 ? <Loader2 className="w-3 h-3 animate-spin" aria-hidden /> : <Scissors className="w-3 h-3" aria-hidden />}
            {rendering === 0 ? 'Stříhám…' : 'Sestříhat celý servis'}
          </button>
        </div>
      )}
      {renderMsg?.id === 0 && (
        <p className={`text-[10.5px] ${renderMsg.ok ? 'text-emerald-500' : 'text-red-400'}`}>
          {renderMsg.text} {renderMsg.ok && <Link href="/media" className="text-blue-400 hover:underline">Otevřít Návrhy →</Link>}
        </p>
      )}

      {recs.length === 0 && (
        <p className="text-[11px] text-[var(--text-faint)]">
          Zatím žádné natáčení. Spusťte záznam ve Studiu a video pak nahrajte přes iPhone Drop.
        </p>
      )}

      {recs.map(rec => {
        const files = rec.soubory;
        const ready = files.filter(f => f.stav === 'READY');
        const synced = ready.filter(f => f.sync_metoda === 'CHIRP').length;
        const st = STAV[rec.stav] ?? STAV.UPLOADED;
        const recKey = `rec:${rec.id}`;
        const others = recs.filter(r => r.id !== rec.id);
        return (
          <section key={rec.id} className="border border-[var(--border-color)] p-2.5 sm:p-3 space-y-2">
            {/* Hlavička natáčení */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              {renaming?.id === rec.id ? (
                <form className="flex items-center gap-1.5 min-w-0 flex-1" onSubmit={e => { e.preventDefault(); void saveName(); }}>
                  <input
                    autoFocus
                    aria-label="Název natáčení"
                    value={renaming.value}
                    maxLength={60}
                    placeholder="např. Montáž"
                    onChange={e => setRenaming({ id: rec.id, value: e.target.value })}
                    className="min-w-0 flex-1 h-7 bg-[var(--bg-main)] border border-[var(--border-strong)] text-[var(--text-main)] px-2 text-xs rounded-sm focus:outline-none focus:border-blue-500"
                  />
                  <button type="submit" className={`${btn} border-blue-500/40 text-blue-400`}>Uložit</button>
                  <button type="button" onClick={() => setRenaming(null)} className={`${btn} border-[var(--border-color)] text-[var(--text-muted)]`}>Zpět</button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setRenaming({ id: rec.id, value: rec.nazev ?? '' })}
                  className="text-left min-w-0 flex items-center gap-1.5 group"
                  title="Přejmenovat"
                >
                  <span className="text-[12px] font-semibold text-[var(--text-main)] truncate">{rec.label}</span>
                  <Pencil className="w-3 h-3 text-[var(--text-faint)] group-hover:text-blue-400 flex-shrink-0" aria-hidden />
                </button>
              )}
              <span className={`self-start sm:self-auto text-[8.5px] uppercase tracking-widest px-1.5 py-0.5 border flex-shrink-0 ${st.cls}`}>{st.label}</span>
            </div>

            <p className="text-[10.5px] text-[var(--text-muted)] flex items-center gap-1.5 flex-wrap">
              {rec.stav === 'READY' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" aria-hidden />
                : rec.stav === 'FAILED' ? <AlertCircle className="w-3.5 h-3.5 text-red-400" aria-hidden />
                  : rec.stav !== 'CEKA_NA_VIDEO' ? <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" aria-hidden /> : null}
              <span>
                {rec.znacek} značek
                {files.length > 0 && ` · ${files.length} ${files.length === 1 ? 'video' : files.length < 5 ? 'videa' : 'videí'}`}
                {rec.totalSec > 0 && ` · ${dur(rec.totalSec)}`}
                {rec.stav === 'READY' && ready.length > 0 && rec.znacek > 0 && (synced === ready.length
                  ? ' · spárováno pípnutím'
                  : synced > 0 ? ` · pípnutím ${synced}/${ready.length}, zbytek podle času iPhonu` : ' · podle času iPhonu (pípnutí nenalezeno)')}
                {rec.reel && <> · reel <Link href="/media" className="text-blue-400 hover:underline">{REEL_STAV[rec.reel.stav] ?? rec.reel.stav}</Link></>}
              </span>
            </p>
            {rec.chyba && <p className="text-[11px] text-red-400">{rec.chyba}</p>}
            {rec.stav === 'READY' && rec.znacek > 0 && (
              <p className="text-[10px] text-[var(--text-faint)]">
                {rec.analyza.stav === 'RUNNING' ? 'Hledám úvodní záběry…'
                  : rec.analyza.stav === 'READY'
                    ? `Hooky: ${rec.analyza.kandidatu} kandidátů (lokálně)${rec.analyza.gemini === 'ok' ? ` · Gemini popsal ${rec.analyza.useku} úseků` : rec.analyza.gemini === 'failed' ? ' · Gemini selhal' : ''}`
                    : rec.analyza.stav === 'FAILED' ? 'Hledání hooků selhalo' : 'Hledání hooků čeká ve frontě'}
                {rec.analyza.chyba && <span className="text-red-400 break-words"> — {rec.analyza.chyba}</span>}
              </p>
            )}

            {/* Videa */}
            {files.length > 0 && (
              <ul className="divide-y divide-[var(--border-color)] border border-[var(--border-color)]">
                {files.map(f => {
                  const fs = STAV[f.stav] ?? STAV.UPLOADED;
                  const fKey = `file:${f.id}`;
                  return (
                    <li key={f.id} className="p-2 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono truncate text-[var(--text-main)]">{f.nazev}</span>
                        <span className={`text-[8.5px] uppercase tracking-widest px-1.5 py-0.5 border flex-shrink-0 ${fs.cls}`}>
                          {f.stav === 'UPLOADING' ? `${Math.floor((f.prijato / f.velikost) * 100)} %` : fs.label}
                        </span>
                      </div>
                      {f.stav === 'READY' && (
                        <p className="text-[10px] text-[var(--text-faint)] font-mono">
                          {f.trvani_s ? dur(f.trvani_s) : '—'} · {f.sirka}×{f.vyska} · {f.fps ? Math.round(f.fps) : '?'} fps
                          {f.vfr ? ' (proměnlivé → 30 CFR)' : ''}{f.hdr ? ' · HDR → SDR' : ''}
                          {f.chirpu !== null ? ` · pípnutí ${f.chirpu}` : ''}
                        </p>
                      )}
                      {f.stav === 'UPLOADING' && (
                        <p className="text-[10px] text-[var(--text-faint)]">Nedokončeno — vyberte soubor v iPhone Drop znovu a nahrávání naváže.</p>
                      )}
                      {f.chyba && <p className="text-[10px] text-red-400 break-words">{f.chyba}</p>}
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {others.length > 0 && (
                          <select
                            aria-label={`Natáčení pro ${f.nazev}`}
                            value=""
                            disabled={busy !== null}
                            onChange={e => {
                              const target = Number(e.target.value);
                              if (target) void call(`move:${f.id}`, `/api/recordings/files/${f.id}`, { method: 'PATCH', body: JSON.stringify({ zaznamId: target }) });
                            }}
                            className="h-7 max-w-full bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-muted)] px-1.5 text-[10px] rounded-sm"
                          >
                            <option value="">Přesunout k jinému natáčení…</option>
                            {others.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                          </select>
                        )}
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => remove(fKey, `/api/recordings/files/${f.id}`)}
                          className={`${btn} ${armed === fKey ? 'border-red-500 bg-red-500/15 text-red-400' : 'border-[var(--border-color)] text-[var(--text-muted)] hover:text-red-400'}`}
                        >
                          {busy === fKey ? <Loader2 className="w-3 h-3 animate-spin" aria-hidden /> : <Trash2 className="w-3 h-3" aria-hidden />}
                          {armed === fKey ? 'Opravdu smazat video?' : 'Smazat video'}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Akce natáčení */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy !== null || rendering !== null || ready.length === 0 || rec.znacek === 0}
                onClick={() => render(rec.id, [rec.id], DEFAULT_REEL_SECONDS)}
                title={ready.length === 0 ? 'Nejdřív musí být video připravené' : rec.znacek === 0 ? 'Natáčení nemá značky ze Studia' : undefined}
                className={`${btn} border-blue-500/40 text-blue-400 hover:bg-blue-500/10`}
              >
                {rendering === rec.id ? <Loader2 className="w-3 h-3 animate-spin" aria-hidden /> : <Scissors className="w-3 h-3" aria-hidden />}
                {rendering === rec.id ? 'Stříhám… (2–4 min)' : rec.reel ? 'Přestříhat reel' : 'Sestříhat reel'}
              </button>
              <button
                type="button"
                disabled={busy !== null || rendering === rec.id}
                onClick={() => remove(recKey, `/api/recordings/${rec.id}`)}
                className={`${btn} ${armed === recKey ? 'border-red-500 bg-red-500/15 text-red-400' : 'border-[var(--border-color)] text-[var(--text-muted)] hover:text-red-400'}`}
              >
                {busy === recKey ? <Loader2 className="w-3 h-3 animate-spin" aria-hidden /> : <Trash2 className="w-3 h-3" aria-hidden />}
                {armed === recKey
                  ? `Opravdu smazat natáčení${files.length ? ' i s videem' : ''}?`
                  : 'Smazat natáčení'}
              </button>
            </div>
            {renderMsg?.id === rec.id && (
              <p className={`text-[10.5px] ${renderMsg.ok ? 'text-emerald-500' : 'text-red-400'}`}>
                {renderMsg.text} {renderMsg.ok && <Link href="/media" className="text-blue-400 hover:underline">Otevřít Návrhy →</Link>}
              </p>
            )}
          </section>
        );
      })}
    </Card>
  );
}
