'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useDialog } from '@/components/ui/useDialog';
import Link from 'next/link';
import {
  AlertTriangle, ArrowLeft, Check, Clapperboard, ExternalLink, Film, Loader2, RefreshCw, Search, Sparkles, X,
} from 'lucide-react';

interface OrderRow { id: number; znacka: string; model: string | null; stav: string; natoceni: number; pouzitelnych: number }
interface Recording { id: number; nazev: string | null; label: string; totalSec: number; znacek: number; usable: boolean; reason: string | null }
interface Setup {
  order: { id: number; znacka: string; model: string | null; kalibr: string | null; material_pouzdra: string | null; stav: string };
  recordings: Recording[];
  reels: { id: number; stav: string; natoceni: string | null }[];
}

const REEL_STAV: Record<string, string> = {
  PENDING: 'čeká na střih', PROCESSING: 'právě se stříhá', READY_FOR_REVIEW: 'ke schválení', APPROVED: 'schválený',
  REJECTED: 'odmítnutý', PUBLISHING: 'publikuje se', PUBLISHED: 'na Instagramu', FAILED: 'střih selhal', SCHEDULED: 'naplánovaný',
};

const dur = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min` : `${s} s`);
const watchName = (o: { znacka: string; model: string | null }) =>
  [o.znacka, o.model].filter(Boolean).map(v => v!.charAt(0).toUpperCase() + v!.slice(1)).join(' ');

/**
 * „Vytvořit reel" — jediné místo, kde reel vzniká.
 * 1. zakázka → 2. přehled: údaje zakázky, natáčení (co jde použít a proč ne), popisek → Sestříhat.
 * Okno nedovolí nic, na čem by střih spadl: nepoužitelná natáčení nejdou zaškrtnout, právě stříhaný
 * výběr nejde spustit znovu, publikovaný reel se nepřepíše (stejný výběr = nový reel).
 */
export function NewReelModal({ initialOrderId = null, onClose, onCreate }: {
  initialOrderId?: number | null;
  onClose: () => void;
  onCreate: (orderId: number, recordingIds: number[], caption: string, hashtags: string) => void;
}) {
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [query, setQuery] = useState('');
  const [orderId, setOrderId] = useState<number | null>(initialOrderId);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [caption, setCaption] = useState('');
  const [hashtags, setHashtags] = useState('');
  const [captionState, setCaptionState] = useState<'idle' | 'loading' | 'ok' | 'failed'>('idle');
  const [captionKey, setCaptionKey] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useDialog(true, onClose);

  useEffect(() => {
    fetch('/api/media/reel-setup')
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(d => setOrders(d.orders))
      .catch(() => setError('Zakázky se nepodařilo načíst.'));
  }, []);

  const captionRequest = useRef(0);
  const writeCaption = useCallback(async (oid: number, ids: number[]) => {
    const request = ++captionRequest.current;
    setCaptionState('loading');
    setCaptionKey(JSON.stringify(ids));
    try {
      const r = await fetch('/api/social/caption', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: oid, recordingIds: ids }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      if (request !== captionRequest.current) return; // mezitím jiná zakázka nebo nový pokus
      setCaption(d.caption || '');
      setHashtags(d.hashtags || '');
      setCaptionState(d.note ? 'failed' : 'ok');
    } catch {
      if (request === captionRequest.current) setCaptionState('failed');
    }
  }, []);

  // Zakázka vybrána → načíst natáčení, předvybrat všechna použitelná (= celý servis) a napsat popisek.
  useEffect(() => {
    if (!orderId) return;
    let alive = true;
    Promise.resolve()
      .then(() => {
        // Reset až mimo tělo efektu (react-hooks/set-state-in-effect).
        if (!alive) return null;
        setSetup(null);
        setError(null);
        captionRequest.current++;
        setCaption('');
        setCaptionState('idle');
        return fetch(`/api/media/reel-setup?orderId=${orderId}`);
      })
      .then(async r => { if (!r) return null; const d = await r.json(); if (!r.ok) throw new Error(d.error); return d as Setup; })
      .then(d => {
        if (!alive || !d) return;
        setSetup(d);
        const ids = d.recordings.filter(r => r.usable).map(r => r.id);
        setSelected(ids);
        if (ids.length) void writeCaption(d.order.id, ids);
      })
      .catch(e => alive && setError(e instanceof Error && e.message ? e.message : 'Zakázku se nepodařilo načíst.'));
    return () => { alive = false; };
  }, [orderId, writeCaption]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (orders || []).filter(o => !q || `${o.id} ${o.znacka} ${o.model || ''}`.toLowerCase().includes(q));
  }, [orders, query]);

  const key = JSON.stringify([...selected].sort((a, b) => a - b));
  const same = setup?.reels.find(r => r.natoceni === key && !['PUBLISHED', 'PUBLISHING', 'SCHEDULED'].includes(r.stav)) ?? null;
  const running = same?.stav === 'PROCESSING';
  const captionStale = captionState === 'ok' && captionKey !== JSON.stringify(selected) && selected.length > 0;
  const canCreate = !!setup && selected.length > 0 && !running && captionState !== 'loading';

  const toggle = (id: number) => setSelected(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

  const label = 'text-[9px] uppercase tracking-[0.18em] text-[var(--text-faint)] font-semibold';

  return createPortal(
    <div 
      ref={dialogRef} role="dialog" aria-modal="true" aria-label="Nový reel" tabIndex={-1} className="outline-none fixed inset-0 bg-black/80 backdrop-blur-md z-[99999] flex items-center justify-center p-2 sm:p-4 select-none"
      style={{
        paddingLeft: 'max(0.75rem, env(safe-area-inset-left, 0.75rem))',
        paddingRight: 'max(0.75rem, env(safe-area-inset-right, 0.75rem))',
        paddingTop: 'max(0.75rem, env(safe-area-inset-top, 0.75rem))',
        paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0.75rem))',
      }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-[760px] max-h-[94dvh] bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-2xl flex flex-col">
        {/* Hlavička */}
        <div className="flex items-center gap-2 px-3 sm:px-4 h-11 border-b border-[var(--border-color)] flex-shrink-0">
          {setup && !initialOrderId ? (
            <button type="button" onClick={() => { setOrderId(null); setSetup(null); }} aria-label="Zpět na výběr zakázky"
              className="h-7 w-7 -ml-1 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-main)]">
              <ArrowLeft className="w-4 h-4" />
            </button>
          ) : <Film className="w-4 h-4 text-pink-400" aria-hidden />}
          <h3 className="flex-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-[var(--text-main)] truncate">
            {setup ? `Nový reel · ${watchName(setup.order)}` : 'Nový reel'}
          </h3>
          <button type="button" onClick={onClose} aria-label="Zavřít"
            className="h-7 w-7 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-main)]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 p-3 sm:p-4 space-y-4">
          {error && <p role="alert" className="text-[11px] p-2.5 border border-red-500/30 bg-red-500/10 text-red-400">{error}</p>}

          {/* Krok 1: zakázka */}
          {!orderId && (
            <div className="space-y-2">
              <p className={label}>1 · Vyberte zakázku</p>
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)]" aria-hidden />
                <input aria-label="Hledat zakázku" autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="Značka, model nebo číslo zakázky"
                  className="w-full h-9 pl-8 pr-2.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-pink-500 placeholder:text-[var(--text-faint)]" />
              </div>
              <div className="border border-[var(--border-color)] divide-y divide-[var(--border-color)]">
                {!orders && !error && <p className="p-3 text-[11px] text-[var(--text-faint)]">Načítám zakázky…</p>}
                {orders && filtered.length === 0 && <p className="p-3 text-[11px] text-[var(--text-faint)]">Nic nenalezeno.</p>}
                {filtered.map(o => {
                  const ok = o.pouzitelnych > 0;
                  return (
                    <button key={o.id} type="button" onClick={() => setOrderId(o.id)}
                      className="w-full px-3 py-2.5 flex items-center gap-3 text-left hover:bg-[var(--bg-hover)] transition-colors touch-manipulation">
                      <span className="font-mono text-[10px] text-[var(--text-faint)] w-8 flex-shrink-0">#{o.id}</span>
                      <span className="flex-1 min-w-0 truncate text-xs text-[var(--text-main)]">{watchName(o)}</span>
                      <span className={`text-[10px] flex-shrink-0 ${ok ? 'text-emerald-500' : 'text-[var(--text-faint)]'}`}>
                        {o.natoceni === 0 ? 'bez natáčení' : ok ? `${o.pouzitelnych}× natáčení připraveno` : 'natáčení se připravuje'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {orderId && !setup && !error && (
            <p className="py-8 text-center text-[11px] text-[var(--text-faint)] flex items-center justify-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Načítám zakázku…
            </p>
          )}

          {setup && (
            <>
              {/* Zakázka */}
              <div className="flex items-start justify-between gap-3 p-3 border border-[var(--border-color)] bg-[var(--bg-main)]">
                <div className="min-w-0">
                  <p className="text-sm text-[var(--text-main)] tracking-wide">{watchName(setup.order)}</p>
                  <p className="text-[10.5px] text-[var(--text-muted)] mt-0.5">
                    {[`Zakázka #${setup.order.id}`, setup.order.kalibr && `kalibr ${setup.order.kalibr}`, setup.order.material_pouzdra].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <Link href={`/orders/${setup.order.id}`} target="_blank"
                  className="flex-shrink-0 text-[9.5px] uppercase tracking-widest text-blue-400 hover:underline flex items-center gap-1">
                  Opravit <ExternalLink className="w-3 h-3" />
                </Link>
              </div>

              {/* Natáčení */}
              <div className="space-y-2">
                <div className="flex items-baseline justify-between gap-2">
                  <p className={label}>2 · Natáčení do reelu</p>
                </div>
                {setup.recordings.length === 0 ? (
                  <div className="p-3 border border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-600 dark:text-amber-300 space-y-1">
                    <p>Zakázka zatím nemá žádné natáčení.</p>
                    <p>Natočte servis ve <Link href="/studio" className="underline">Studiu</Link> a nahrajte video z iPhonu.</p>
                  </div>
                ) : (
                  <div className="border border-[var(--border-color)] divide-y divide-[var(--border-color)]">
                    {setup.recordings.map(r => {
                      const on = selected.includes(r.id);
                      return (
                        <label key={r.id}
                          className={`flex items-start gap-3 px-3 py-2.5 touch-manipulation ${r.usable ? 'cursor-pointer hover:bg-[var(--bg-hover)]' : 'opacity-60 cursor-not-allowed'}`}>
                          <input type="checkbox" checked={on} disabled={!r.usable} onChange={() => toggle(r.id)}
                            className="mt-0.5 accent-pink-500 w-4 h-4 flex-shrink-0" />
                          <span className="flex-1 min-w-0">
                            <span className="flex items-center gap-2">
                              <Clapperboard className="w-3.5 h-3.5 text-[var(--text-faint)] flex-shrink-0" aria-hidden />
                              <span className="text-xs text-[var(--text-main)] truncate">{r.label}</span>
                            </span>
                            {r.usable ? (
                              <span className="block text-[10px] text-[var(--text-faint)] mt-0.5 pl-5.5">{dur(r.totalSec)} videa · {r.znacek} značek</span>
                            ) : (
                              <span className="block text-[10px] text-amber-500 mt-0.5 pl-5.5">{r.reason}</span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
                {setup.recordings.some(r => r.usable) && selected.length === 0 && (
                  <p className="text-[10.5px] text-amber-500">Zaškrtněte aspoň jedno natáčení.</p>
                )}
                {same && (
                  <p className={`text-[10.5px] p-2.5 border flex items-start gap-2 ${running ? 'border-red-500/30 bg-red-500/10 text-red-400' : 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300'}`}>
                    <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-px" aria-hidden />
                    {running
                      ? `Reel #${same.id} z tohoto výběru se právě stříhá — počkejte, až doběhne.`
                      : `Z tohoto výběru už je reel #${same.id} (${REEL_STAV[same.stav] ?? same.stav}). Sestříháním ho nahradíte novou verzí — popisek níž se použije.`}
                  </p>
                )}
              </div>

              {/* Popisek */}
              {selected.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className={label}>3 · Popisek pro Instagram</p>
                    <button type="button" disabled={captionState === 'loading'} onClick={() => void writeCaption(setup.order.id, selected)}
                      className="text-[9.5px] uppercase tracking-widest text-amber-500 hover:underline disabled:opacity-50 flex items-center gap-1">
                      {captionState === 'loading' ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Napsat znovu
                    </button>
                  </div>
                  {captionState === 'loading' ? (
                    <div className="h-36 border border-[var(--border-color)] bg-[var(--bg-main)] flex items-center justify-center gap-2 text-[11px] text-[var(--text-faint)]">
                      <Sparkles className="w-3.5 h-3.5 text-amber-400 animate-pulse" /> Píšu popisek z údajů zakázky a natáčení…
                    </div>
                  ) : (
                    <textarea value={caption} onChange={e => setCaption(e.target.value)} rows={7} aria-label="Popisek pro Instagram"
                      placeholder="Popisek se nepodařilo napsat — napište ho sem, nebo ho doplňte po střihu."
                      className="w-full p-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs leading-relaxed text-[var(--text-main)] focus:outline-none focus:border-pink-500 resize-none" />
                  )}
                  {hashtags && captionState !== 'loading' && <p className="text-[10.5px] text-blue-400 font-mono break-words">{hashtags}</p>}
                  {captionStale && <p className="text-[10px] text-amber-500">Změnili jste výběr natáčení — zvažte „Napsat znovu“.</p>}
                  {captionState === 'failed' && <p className="text-[10px] text-amber-500">AI teď není dostupná — popisek je jen z údajů zakázky.</p>}
                </div>
              )}
            </>
          )}
        </div>

        {/* Patička */}
        {setup && (
          <div className="flex items-center justify-end gap-3 px-3 sm:px-4 py-2.5 border-t border-[var(--border-color)] flex-shrink-0">
            <button type="button" disabled={!canCreate}
              onClick={() => onCreate(setup.order.id, [...selected].sort((a, b) => a - b), caption.trim(), hashtags)}
              className="h-10 px-5 bg-pink-600 hover:bg-pink-500 disabled:opacity-40 text-white text-[10.5px] font-semibold uppercase tracking-[0.15em] flex items-center gap-2 flex-shrink-0 touch-manipulation">
              <Check className="w-4 h-4" /> {same && !running ? 'Sestříhat znovu' : 'Sestříhat reel'}
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
