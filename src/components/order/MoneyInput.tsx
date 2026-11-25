// ── Finance: sdílené styly a pole s měnou ──
export const FIN = {
  lbl: 'block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1',
  inp: 'w-full h-[34px] px-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-sm font-mono text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm placeholder:text-[var(--text-faint)] placeholder:text-[11px] placeholder:font-sans',
  sel: 'w-full h-[34px] px-2 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm',
  sec: 'text-[9px] uppercase tracking-[0.2em] text-[var(--text-muted)] font-semibold mb-2',
};

export function MoneyInput({ label, value, onChange, placeholder = '0', unit = 'Kč', accent }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; unit?: string; accent?: boolean }) {
  return (
    <label className="block">
      <span className={FIN.lbl}>{label}</span>
      <div className="relative">
        <input type="number" inputMode="decimal" min={0} max={10000000} step="any" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
          className={`${FIN.inp} pr-9 ${accent ? 'font-bold text-emerald-600 dark:text-emerald-400 focus:border-emerald-500' : ''}`} />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-mono text-[var(--text-faint)] pointer-events-none">{unit}</span>
      </div>
    </label>
  );
}

