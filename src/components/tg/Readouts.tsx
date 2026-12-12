'use client';
import { AVG_OPTIONS, BPH_OPTIONS, fmt, fmtSigned, type TgBph, type TgState, type TgStatus } from './types';

type Tone = 'ok' | 'warn' | 'bad' | 'none';
const TONE: Record<Tone, string> = {
  ok: 'text-emerald-500 dark:text-emerald-400',
  warn: 'text-amber-500 dark:text-amber-400',
  bad: 'text-red-500 dark:text-red-400',
  none: 'text-[var(--text-main)]',
};
export const rateTone = (v: number | null | undefined): Tone => (v == null ? 'none' : Math.abs(v) <= 5 ? 'ok' : Math.abs(v) <= 15 ? 'warn' : 'bad');
export const ampTone = (v: number | null | undefined): Tone => (v == null ? 'none' : v >= 250 ? 'ok' : v >= 200 ? 'warn' : 'bad');
export const beTone = (v: number | null | undefined): Tone => (v == null ? 'none' : v <= 0.5 ? 'ok' : v <= 1.0 ? 'warn' : 'bad');
export const toneClass = (t: Tone) => TONE[t];
const BAR: Record<Tone, string> = { ok: 'bg-emerald-500', warn: 'bg-amber-500', bad: 'bg-red-500', none: 'bg-[var(--border-strong)]' };

const label = 'text-[9.5px] font-semibold tracking-[0.2em] uppercase text-[var(--text-faint)]';

function Big({ name, value, unit, tone, ready, sub, title }: { name: string; value: string; unit: string; tone: Tone; ready: boolean; sub?: React.ReactNode; title?: string }) {
  return (
    <div className="relative border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 pt-2.5 pb-2 min-w-0 overflow-hidden" title={title}>
      <span className={`absolute inset-x-0 top-0 h-[3px] transition-colors ${ready ? BAR[tone] : 'bg-[var(--border-color)]'}`} aria-hidden />
      <p className={label}>{name}</p>
      <p className={`mt-1.5 font-mono tabular-nums leading-none text-[34px] xl:text-[42px] font-light transition-colors ${ready ? toneClass(tone) : 'text-[var(--text-faint)] opacity-60'}`}>
        {value}<span className="text-[13px] ml-1.5 text-[var(--text-faint)] font-sans">{unit}</span>
      </p>
      <div className="mt-1.5 min-h-[14px] text-[10.5px] font-mono text-[var(--text-muted)] truncate">{sub}</div>
    </div>
  );
}

export function Readouts({ state, status, busy, onSettings }: {
  state: TgState | null;
  status: TgStatus | null;
  busy: boolean;
  onSettings: (patch: Partial<TgStatus['settings']>) => void;
}) {
  const s = state;
  const avg = status?.settings.avgSeconds ?? null;
  const win = s?.windowSeconds ?? null;
  // Hodnoty jsou „hotové" až když data pokrývají celé okno průměrování (jako WOS červená → zelená).
  const ready = s?.status === 'locked' && win != null && avg != null && win >= avg * 0.95;
  const bphSetting: TgBph = status?.settings.bph ?? 'auto';
  const lift = status?.settings.liftAngle ?? s?.liftAngle ?? null;

  return (
    <div className="space-y-2 flex-shrink-0">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        <Big name="Chod" value={fmtSigned(s?.rate, 1)} unit="s/d" tone={rateTone(s?.rate)} ready={ready}
          title="Zelená do ±5 s/d, oranžová do ±15 s/d"
          sub={s?.rate != null ? (s.rate > 0 ? 'předbíhá' : s.rate < 0 ? 'zpožďuje se' : 'přesně') : null} />
        <Big name="Amplituda" value={fmt(s?.amplitude, 0)} unit="°" tone={ampTone(s?.amplitude)} ready={ready}
          title="Zelená od 250°, oranžová 200–250°"
          sub={s && (s.amplitudeTic != null || s.amplitudeToc != null) ? <>tik {fmt(s.amplitudeTic, 0)}° · tak {fmt(s.amplitudeToc, 0)}°</> : null} />
        <Big name="Chyba úderu" value={fmt(s?.beatError, 1)} unit="ms" tone={beTone(s?.beatError)} ready={ready}
          title="Zelená do 0,5 ms, oranžová do 1,0 ms" />
        <div className="relative border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 pt-2.5 pb-2 min-w-0 overflow-hidden">
          <span className="absolute inset-x-0 top-0 h-[3px] bg-blue-500/70" aria-hidden />
          <div className="flex items-center justify-between gap-2">
            <p className={label}>BPH</p>
            {s?.bphAuto && bphSetting === 'auto' ? <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 border border-blue-500/40 text-blue-400">auto</span> : null}
          </div>
          <p className={`mt-1.5 font-mono tabular-nums leading-none text-[34px] xl:text-[42px] font-light ${s?.bph ? 'text-[var(--text-main)]' : 'text-[var(--text-faint)] opacity-60'}`}>
            {s?.bph ? s.bph.toLocaleString('cs-CZ') : '—'}
          </p>
          <select aria-label="Vynutit BPH" value={String(bphSetting)} disabled={busy || !status}
            onChange={e => onSettings({ bph: e.target.value === 'auto' ? 'auto' : Number(e.target.value) })}
            className="mt-1 h-[18px] w-full bg-[var(--bg-main)] border border-[var(--border-strong)] text-[10.5px] text-[var(--text-main)] focus:outline-none focus:border-blue-500">
            <option value="auto">Automaticky</option>
            {BPH_OPTIONS.map(b => <option key={b} value={b}>{b.toLocaleString('cs-CZ')}</option>)}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 py-1.5">
        <label className="flex items-center gap-2">
          <span className={label}>Zdvihový úhel</span>
          <input key={String(lift)} type="number" min={28} max={72} step={0.5} defaultValue={lift ?? ''} disabled={busy || !status}
            aria-label="Zdvihový úhel ve stupních"
            onBlur={e => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 28 && v <= 72 && v !== lift) onSettings({ liftAngle: Math.round(v * 2) / 2 }); }}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            className="w-16 h-6 px-1.5 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[11px] font-mono text-[var(--text-main)] focus:outline-none focus:border-blue-500" />
          <span className="text-[10px] text-[var(--text-faint)]">°</span>
        </label>
        <div className="flex items-center gap-2" role="group" aria-label="Okno průměrování">
          <span className={label}>Okno</span>
          <div className="flex">
            {AVG_OPTIONS.map(o => (
              <button key={o} type="button" aria-pressed={avg === o} disabled={busy || !status} onClick={() => onSettings({ avgSeconds: o })}
                className={`h-6 px-2 text-[10.5px] font-mono border -ml-px first:ml-0 ${avg === o ? 'border-blue-500/60 bg-blue-600/15 text-blue-400 relative z-10' : 'border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)]'} disabled:opacity-50`}>
                {o} s
              </button>
            ))}
          </div>
        </div>
        <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] font-mono text-[var(--text-muted)] ml-auto">
          <Stat k="Kvalita" v={s?.quality != null ? `${fmt(s.quality, 0)} %` : '—'} />
          <Stat k="SNR" v={s?.snrDb != null ? `${fmt(s.snrDb, 0)} dB` : '—'} />
          <Stat k="Úderů" v={fmt(s?.beats, 0)} />
          <Stat k="Rozptyl" v={s?.residualUs != null ? `${fmt(s.residualUs, 0)} µs` : '—'} />
          <Stat k="Pokrytí" v={win != null && avg != null ? `${Math.min(win, avg).toFixed(1)} / ${avg} s` : '—'} />
        </dl>
      </div>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return <div className="flex items-baseline gap-1.5"><dt className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-sans">{k}</dt><dd className="text-[var(--text-main)]">{v}</dd></div>;
}
