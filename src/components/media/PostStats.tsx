'use client';

import { useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Snapshot { key: string; at: string; age_h: number; values: Record<string, number> }
interface Metrics { snapshots: Snapshot[]; now?: Snapshot | null; skipped?: string[]; error?: string | null; error_at?: string | null }

const MILESTONES = [
  { key: '24h', hours: 24, label: '24 h' },
  { key: '3d', hours: 72, label: '3 dny' },
  { key: '7d', hours: 168, label: '7 dní' },
];

const parse = (json: string | null | undefined): Metrics => {
  try { const v = json ? JSON.parse(json) : null; if (v && Array.isArray(v.snapshots)) return v; } catch { /* prázdné */ }
  return { snapshots: [] };
};

/** Délka hotového reelu z kontroly kvality („59.7 s"). */
const reelLength = (kontrola: string | null | undefined): number | null => {
  try {
    const c = (JSON.parse(kontrola || 'null')?.checks ?? []) as { name: string; value: string }[];
    const v = parseFloat(c.find(x => x.name === 'Délka')?.value ?? '');
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch { return null; }
};

const fmtInt = (n: number | undefined) => (n === undefined ? '—' : n.toLocaleString('cs-CZ'));
const pct = (a: number | undefined, b: number | undefined) =>
  a === undefined || !b ? null : `${((a / b) * 100).toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} %`;
const when = (iso: string) => new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * Statistiky publikovaného příspěvku (fáze 5): snímky po 24 h / 3 dnech / 7 dnech + ruční aktualizace.
 * Ukazuje jen čísla od Instagramu a poměry z nich — žádné odhadované skóre.
 */
export function PostStats({ assetId, typ, metrikyJson, kontrolaJson, publishedAt, onUpdated }: {
  assetId: number;
  typ: string;
  metrikyJson: string | null | undefined;
  kontrolaJson?: string | null;
  publishedAt: string | null | undefined;
  onUpdated: (metrikyJson: string) => void;
}) {
  const m = parse(metrikyJson);
  const all = [...m.snapshots, ...(m.now ? [m.now] : [])].sort((a, b) => a.at.localeCompare(b.at));
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const shown = all.find(s => s.key === pick) ?? all[all.length - 1] ?? null;
  const v = shown?.values ?? {};
  const isReel = typ === 'REEL';
  const length = isReel ? reelLength(kontrolaJson) : null;

  const refresh = async () => {
    setBusy(true); setErr(null);
    try {
      const res = await fetch('/api/social/insights', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ assetId }) });
      const data = await res.json().catch(() => ({}));
      if (data.metrics) { onUpdated(JSON.stringify(data.metrics)); setPick(null); }
      if (!res.ok || data.error) setErr(data.error || 'Statistiky se nepodařilo načíst');
    } catch { setErr('Hub neodpovídá'); }
    finally { setBusy(false); }
  };

  const next = publishedAt
    ? MILESTONES.find(ms => !m.snapshots.some(s => s.key === ms.key))
    : null;
  const nextAt = next && publishedAt ? new Date(Date.parse(publishedAt) + next.hours * 3_600_000) : null;

  // Skip rate Meta vrací v procentech; kdyby přišel zlomek (0–1), přepočítá se.
  const skip = v.reels_skip_rate === undefined ? undefined : v.reels_skip_rate <= 1 ? v.reels_skip_rate * 100 : v.reels_skip_rate;
  const watchSec = v.ig_reels_avg_watch_time === undefined ? undefined : v.ig_reels_avg_watch_time / 1000;

  const tile = (label: string, value: string, hint?: string) => (
    <div className="p-2 border border-[var(--border-color)] bg-[var(--bg-main)] min-w-0" title={hint}>
      <p className="text-[8.5px] uppercase tracking-wider text-[var(--text-faint)] truncate">{label}</p>
      <p className="text-sm text-[var(--text-main)] font-mono mt-0.5 truncate">{value}</p>
    </div>
  );

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1">
          {all.map(s => (
            <button key={s.key + s.at} type="button" onClick={() => setPick(s.key)}
              className={`h-6 px-2 text-[9.5px] border ${shown?.key === s.key ? 'border-blue-500 bg-blue-500/10 text-[var(--text-main)] font-semibold' : 'border-[var(--border-color)] text-[var(--text-muted)]'}`}
              title={`Staženo ${when(s.at)} (${s.age_h} h po publikaci)`}>
              {s.key === 'now' ? 'Teď' : MILESTONES.find(x => x.key === s.key)?.label ?? s.key}
            </button>
          ))}
        </div>
        <button type="button" onClick={refresh} disabled={busy}
          className="text-[9.5px] uppercase tracking-wider text-blue-400 hover:underline disabled:opacity-50 flex items-center gap-1">
          <RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} /> Aktualizovat
        </button>
      </div>

      {shown ? (
        <>
          {isReel && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {tile('Zůstalo přes 3 s', skip === undefined ? '—' : `${(100 - skip).toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} %`,
                'Kolik diváků neodešlo v prvních 3 vteřinách — měří, jestli zabral úvodní záběr (Meta: reels_skip_rate, odhad „ve vývoji")')}
              {tile('Průměrně sledováno', watchSec === undefined ? '—' : `${watchSec.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} s${length ? ` · ${Math.round((watchSec / length) * 100)} %` : ''}`,
                length ? `Z ${length} s videa` : undefined)}
              {tile('Sdílení / dosah', pct(v.shares, v.reach) ?? '—', 'Sdílení jsou podle Instagramu nejsilnější signál pro doporučení')}
              {tile('Uložení / dosah', pct(v.saved, v.reach) ?? '—')}
            </div>
          )}
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
            {tile('Zhlédnutí', fmtInt(v.views))}
            {tile('Dosah', fmtInt(v.reach), 'Kolik různých účtů příspěvek vidělo (odhad Mety)')}
            {tile('Lajky', fmtInt(v.likes))}
            {tile('Komentáře', fmtInt(v.comments))}
            {tile('Uložení', fmtInt(v.saved))}
            {tile('Sdílení', fmtInt(v.shares))}
          </div>
          {!isReel && (
            <div className="grid grid-cols-3 gap-1.5">
              {tile('Návštěvy profilu', fmtInt(v.profile_visits))}
              {tile('Nová sledování', fmtInt(v.follows))}
              {tile('Sdílení / dosah', pct(v.shares, v.reach) ?? '—')}
            </div>
          )}
          <p className="text-[9.5px] text-[var(--text-faint)]">
            Staženo {when(shown.at)} · {shown.age_h} h po publikaci. Instagram čísla dopočítává až 48 h.
            {m.skipped?.length ? ` Instagram nevrátil: ${m.skipped.join(', ')}.` : ''}
          </p>
        </>
      ) : (
        <p className="text-[10.5px] text-[var(--text-faint)] p-2.5 border border-dashed border-[var(--border-color)]">
          Zatím bez statistik.{nextAt ? ` První se stáhnou automaticky ${when(nextAt.toISOString())} (24 h po publikaci) — Hub musí běžet.` : ''}
        </p>
      )}

      {shown && nextAt && (
        <p className="text-[9.5px] text-[var(--text-faint)]">Další snímek ({next!.label}) {when(nextAt.toISOString())}.</p>
      )}
      {(err || m.error) && (
        <p role="alert" className="text-[10px] text-amber-600 dark:text-amber-300 flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-px" /> {err || m.error}
        </p>
      )}
    </div>
  );
}
