'use client';
import { useEffect, useRef } from 'react';
import { Info, X } from 'lucide-react';
import type { TgFilter, TgSettings, TgStatus } from './types';

const FILTERS: { v: TgFilter; label: string }[] = [
  { v: 'standard', label: 'Standardní (1,5–15 kHz)' },
  { v: 'narrow', label: 'Úzký (3–10 kHz) — hlučná dílna' },
  { v: 'wide', label: 'Široký (0,4–20 kHz)' },
];
const label = 'block text-[9.5px] font-semibold tracking-[0.2em] uppercase text-[var(--text-faint)] mb-1';
const field = 'w-full h-8 px-2 bg-[var(--bg-main)] border border-[var(--border-strong)] text-[11.5px] text-[var(--text-main)] focus:outline-none focus:border-blue-500 disabled:opacity-50';

/** Nastavení vstupu: zařízení, filtr, zesílení, korekce amplitudy + rada k Windows. */
export function SettingsDrawer({ open, onClose, status, busy, onSettings }: {
  open: boolean;
  onClose: () => void;
  status: TgStatus | null;
  busy: boolean;
  onSettings: (patch: Partial<TgSettings>) => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const s = status?.settings;
  const disabled = busy || !s;
  const numberCommit = (key: 'gainDb' | 'ampCalOffset' | 'rateCal', min: number, max: number) => (e: React.FocusEvent<HTMLInputElement>) => {
    const raw = e.target.value.replace(',', '.').replace(/[−–]/g, '-').trim();
    const v = Number(raw);
    if (raw !== '' && Number.isFinite(v) && v >= min && v <= max && v !== s?.[key]) onSettings({ [key]: v });
    else e.target.value = String(s?.[key] ?? 0); // neplatná hodnota → zpět na uloženou
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Nastavení timegrapheru">
      <button type="button" aria-label="Zavřít nastavení" className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative w-full max-w-sm h-full bg-[var(--bg-card)] border-l border-[var(--border-strong)] overflow-y-auto">
        <div className="px-4 py-3 border-b border-[var(--border-strong)] bg-[var(--bg-main)] flex items-center justify-between">
          <h2 className="text-[10px] font-semibold tracking-[0.2em] uppercase text-[var(--text-main)]">Nastavení vstupu</h2>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Zavřít" className="h-8 w-8 flex items-center justify-center text-[var(--text-faint)] hover:text-[var(--text-main)]"><X className="w-4 h-4" aria-hidden /></button>
        </div>
        <div className="p-4 space-y-4">
          {!s ? <p className="text-[11px] text-[var(--text-faint)]">Nastavení se načte, až poběží měřicí jádro.</p> : null}
          <div>
            <label className={label} htmlFor="tg-device">Vstupní zařízení</label>
            <select id="tg-device" className={field} disabled={disabled} value={s?.deviceId == null ? '' : String(s.deviceId)}
              onChange={e => onSettings({ deviceId: e.target.value === '' ? null : Number(e.target.value) })}>
              <option value="">Výchozí zařízení Windows</option>
              {(status?.devices ?? []).map(d => <option key={d.id} value={d.id}>{d.name}{d.hostApi ? ` · ${d.hostApi}` : ''}{d.defaultSampleRate ? ` · ${Math.round(d.defaultSampleRate / 1000)} kHz` : ''}</option>)}
            </select>
            {status?.device ? <p className="mt-1 text-[10px] text-[var(--text-faint)]">Teď: {status.device.name}{status.sampleRate ? ` · ${status.sampleRate.toLocaleString('cs-CZ')} Hz` : ''}</p> : null}
          </div>
          <div>
            <label className={label} htmlFor="tg-filter">Filtr</label>
            <select id="tg-filter" className={field} disabled={disabled} value={s?.filter ?? 'standard'} onChange={e => onSettings({ filter: e.target.value as TgFilter })}>
              {FILTERS.map(f => <option key={f.v} value={f.v}>{f.label}</option>)}
            </select>
            <p className="mt-1 text-[10px] text-[var(--text-faint)]">Změna zařízení nebo filtru začne měřit znovu.</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={label} htmlFor="tg-gain">Zesílení (dB)</label>
              <input id="tg-gain" key={`g${s?.gainDb}`} type="number" min={0} max={40} step={1} defaultValue={s?.gainDb ?? 0} disabled={disabled} className={field}
                onBlur={numberCommit('gainDb', 0, 40)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
            </div>
            <div>
              <label className={label} htmlFor="tg-cal">Korekce ampl. (°)</label>
              <input id="tg-cal" key={`c${s?.ampCalOffset}`} type="number" min={-40} max={40} step={0.5} defaultValue={s?.ampCalOffset ?? 0} disabled={disabled} className={field}
                onBlur={numberCommit('ampCalOffset', -40, 40)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
            </div>
          </div>
          <div>
            <label className={label} htmlFor="tg-ratecal">Korekce chodu (krystal zvukovky)</label>
            <div className="flex items-center gap-2">
              <input id="tg-ratecal" key={`r${s?.rateCal}`} type="number" min={-100} max={100} step={0.1} defaultValue={s?.rateCal ?? 0} disabled={disabled} className={field}
                onBlur={numberCommit('rateCal', -100, 100)} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
              <span className="text-[10.5px] text-[var(--text-faint)]">s/d</span>
            </div>
            <p className="mt-1 text-[10px] text-[var(--text-faint)]">Ověř křemenkou: má ukazovat ±0 s/d; rozdíl zadej sem s opačným znaménkem.</p>
          </div>
          <div className="border border-blue-500/30 bg-blue-600/5 p-3 flex gap-2.5">
            <Info className="w-4 h-4 text-blue-400 flex-shrink-0 mt-0.5" aria-hidden />
            <div className="text-[11px] leading-snug text-[var(--text-muted)] space-y-1.5">
              <p className="text-[var(--text-main)]">Ve Windows vypni u vstupu Vylepšení zvuku a potlačení šumu, zesílení mikrofonu dej na 0 dB.</p>
              <p>Vylepšení zvuku mění tvar tiku a amplituda pak vychází špatně. Najdeš to v Nastavení → Systém → Zvuk → vstupní zařízení.</p>
              <p>Korekce amplitudy jen doladí rozdíl proti ověřenému přístroji — běžně 0°.</p>
            </div>
          </div>
          <div className="text-[10.5px] text-[var(--text-faint)] space-y-0.5">
            <p className="uppercase tracking-widest text-[9px]">Klávesy</p>
            <p><kbd className="font-mono">Mezerník</kbd> spustit / zastavit poslech · <kbd className="font-mono">R</kbd> začít měřit znovu</p>
          </div>
        </div>
      </div>
    </div>
  );
}
