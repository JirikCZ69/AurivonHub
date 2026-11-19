'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, GraduationCap, Headphones, RotateCcw } from 'lucide-react';
import { Card } from '@/components/ui/Card';

type Group = { label: string; n: number; score: number; median?: number };
type Finding = {
  key: string; label: string; mode: 'apply' | 'ab' | 'info'; groups: Group[]; gain: number; p: number;
  status: 'recommend' | 'hold' | 'info' | 'ab'; current?: number | string; proposed?: number | string; text: string;
};
type Defaults = { avg_shot_sec: number; max_out_sec: number; ending: 'card' | 'loop' };
type History = { at: string; key: string; from: number | string; to: number | string; reason: string; reverted_at?: string };
type State = {
  reels: number; settled: number; waiting: number; withoutParams: number; missing: number; ready: boolean;
  findings: Finding[]; summary: string; defaults: Defaults; factory: Defaults; history: History[];
};

const MIN = 8;
const LABEL: Record<string, string> = { avg_shot_sec: 'Průměrný záběr', max_out_sec: 'Nejdelší záběr', ending: 'Konec' };
const show = (k: string, v: number | string) =>
  k === 'ending' ? (v === 'loop' ? 'smyčka' : 'karta') : `${String(v).replace('.', ',')} s`;
const when = (iso: string) => new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * Samo-učení střihu reelů: kolik dat chybí, návrhy s čísly, schválení a vrácení změny.
 * Nic se nemění samo — výchozí hodnoty střihu se změní až tlačítkem „Schválit".
 */
export function ReelLearning() {
  const [s, setS] = useState<State | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/social/reel-learning', { cache: 'no-store' });
      if (r.ok) setS(await r.json());
    } catch { /* bez učení se stránka obejde */ }
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const post = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch('/api/social/reel-learning', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Akce se nepovedla');
      setS(d); setMsg({ ok: true, text: ok });
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Chyba' }); await load(); }
    finally { setBusy(false); }
  };

  if (!s) return null;
  const recs = s.findings.filter(f => f.status === 'recommend' || f.status === 'ab');
  const rest = s.findings.filter(f => f.status !== 'recommend' && f.status !== 'ab');
  const changed = (Object.keys(s.defaults) as (keyof Defaults)[]).filter(k => s.defaults[k] !== s.factory[k]);
  const lastChange = [...s.history].reverse().find(h => !h.reverted_at);
  const progress = Math.min(1, s.settled / MIN);

  return (
    <Card className="!p-4 sm:!p-5 border-[var(--border-strong)] space-y-3 min-w-0">
      <button type="button" onClick={() => setOpen(o => !o)} className="w-full flex items-center gap-2 text-left touch-manipulation">
        <GraduationCap className="w-4 h-4 text-violet-500 flex-shrink-0" aria-hidden />
        <span className="text-[10.5px] font-bold uppercase tracking-widest text-[var(--text-main)]">Učení střihu</span>
        {recs.length > 0 && <span className="text-[9px] px-1.5 py-0.5 rounded-sm bg-violet-500/15 text-violet-500 font-semibold">{recs.length} návrh</span>}
        <span className="ml-auto text-[10px] text-[var(--text-faint)] truncate">{s.ready ? `${s.settled} reelů` : `${s.settled} / ${MIN}`}</span>
        <ChevronDown className={`w-4 h-4 text-[var(--text-faint)] transition-transform flex-shrink-0 ${open ? 'rotate-180' : ''}`} />
      </button>

      <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">{s.summary}</p>
      {!s.ready && (
        <div className="h-1.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-sm overflow-hidden" aria-label={`${s.settled} z ${MIN} reelů`}>
          <div className="h-full bg-violet-500/70" style={{ width: `${progress * 100}%` }} />
        </div>
      )}

      {recs.map(f => (
        <div key={f.key} className="border border-violet-500/40 bg-violet-500/5 rounded-sm p-3 space-y-2">
          <p className="text-[11px] leading-relaxed text-[var(--text-main)]">{f.text}</p>
          <GroupTable f={f} />
          {f.status === 'recommend' && f.proposed !== undefined ? (
            <button type="button" disabled={busy}
              onClick={() => { if (window.confirm(`Změnit výchozí ${LABEL[f.key]?.toLowerCase()} na ${show(f.key, f.proposed!)}? Platí pro další střihy, jde vrátit.`)) post({ action: 'apply', key: f.key, value: f.proposed }, 'Schváleno — platí od dalšího střihu.'); }}
              className="h-8 px-3 text-[10.5px] font-semibold uppercase tracking-widest rounded-sm bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-50 touch-manipulation flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5" /> Schválit
            </button>
          ) : (
            <p className="text-[10px] text-[var(--text-faint)] flex items-center gap-1.5"><Headphones className="w-3.5 h-3.5" /> Zvuk se mění jen po poslechu A/B ukázky.</p>
          )}
        </div>
      ))}

      {open && (
        <div className="space-y-3 pt-1">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(Object.keys(s.defaults) as (keyof Defaults)[]).map(k => (
              <div key={k} className="border border-[var(--border-color)] rounded-sm px-3 py-2 min-w-0">
                <div className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold">{LABEL[k]}</div>
                <div className="text-xs text-[var(--text-main)] font-mono">
                  {show(k, s.defaults[k])}
                  {changed.includes(k) && <span className="text-[10px] text-[var(--text-faint)] font-sans"> (původně {show(k, s.factory[k])})</span>}
                </div>
              </div>
            ))}
          </div>
          <p className="text-[10px] leading-relaxed text-[var(--text-faint)]">
            Ladí se jen tempo šablony Servis a výchozí konec. Pořadí podle postupu, délka ~60 s, pravdivé kapitoly, měkký grade a ASMR zvuk zůstávají.
            Návrh vznikne až z {MIN} reelů se statistikami po 3 dnech, při jasném rozdílu (≥ 15 %, p ≤ 0,10) a posune hodnotu nejvýš o 15 %.
          </p>

          {rest.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold">Ostatní parametry</div>
              {rest.map(f => (
                <div key={f.key} className="text-[10.5px] text-[var(--text-muted)] border-l-2 border-[var(--border-color)] pl-2 space-y-1">
                  <p>{f.text}</p>
                  <GroupTable f={f} />
                </div>
              ))}
            </div>
          )}

          {s.history.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold">Historie změn</div>
              {[...s.history].reverse().slice(0, 8).map(h => (
                <p key={h.at} className={`text-[10.5px] ${h.reverted_at ? 'line-through text-[var(--text-faint)]' : 'text-[var(--text-muted)]'}`}>
                  {when(h.at)} · {LABEL[h.key] ?? h.key}: {show(h.key, h.from)} → {show(h.key, h.to)}
                </p>
              ))}
            </div>
          )}
          {lastChange && (
            <button type="button" disabled={busy}
              onClick={() => { if (window.confirm(`Vrátit ${LABEL[lastChange.key]?.toLowerCase()} na ${show(lastChange.key, lastChange.from)}?`)) post({ action: 'revert' }, 'Vráceno.'); }}
              className="h-8 px-3 text-[10.5px] font-semibold uppercase tracking-widest rounded-sm border border-[var(--border-strong)] text-[var(--text-main)] disabled:opacity-50 touch-manipulation flex items-center gap-1.5">
              <RotateCcw className="w-3.5 h-3.5" /> Vrátit poslední změnu
            </button>
          )}
        </div>
      )}

      {msg && (
        <p role="status" className={`text-[11px] flex items-center gap-1.5 ${msg.ok ? 'text-emerald-500' : 'text-red-400'}`}>
          {msg.ok ? <Check className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />} {msg.text}
        </p>
      )}
    </Card>
  );
}

function GroupTable({ f }: { f: Finding }) {
  if (!f.groups?.length) return null;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[10px] text-[var(--text-faint)] font-mono">
      {f.groups.map(g => (
        <span key={g.label}>{g.label}: {g.n}× · skóre {g.score >= 0 ? '+' : ''}{g.score.toFixed(2)}</span>
      ))}
      <span>p = {f.p.toFixed(2)}</span>
    </div>
  );
}
