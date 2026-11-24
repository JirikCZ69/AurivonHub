import { Check, X } from 'lucide-react';

/** Zaškrtávací dlaždice (vstupní prohlídka, příslušenství). */
export function CustomToggle({ label, checked, onChange, onDelete }: {
  label: string; checked: boolean; onChange: (val: boolean) => void; onDelete?: () => void;
}) {
  return (
    <div className="relative flex items-stretch min-w-0">
      <button
        type="button"
        aria-pressed={checked}
        onClick={() => onChange(!checked)}
        className={`flex-1 flex items-center gap-2 sm:gap-2.5 p-2 sm:p-2.5 border transition-all text-left min-w-0 touch-manipulation ${
          checked
            ? 'bg-blue-600/15 border-blue-500 text-blue-600 dark:text-blue-400 font-semibold'
            : 'bg-[var(--bg-main)] border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-main)] hover:border-slate-500'
        }`}
      >
        <span className={`w-4 h-4 flex-shrink-0 flex items-center justify-center border ${
          checked ? 'border-blue-500 bg-blue-600/30' : 'border-[var(--border-strong)] bg-[var(--bg-card)]'
        }`}>
          {checked && <Check className="w-3 h-3 text-blue-600 dark:text-blue-400" aria-hidden />}
        </span>
        <span className="text-[10px] sm:text-[11px] font-semibold tracking-wider uppercase leading-tight select-none break-words hyphens-auto" lang="cs">
          {label}
        </span>
      </button>
      {onDelete && (
        <button
          type="button"
          onClick={onDelete}
          className="w-9 bg-[var(--bg-card)] hover:bg-red-500/20 text-[var(--text-faint)] hover:text-red-400 border-y border-r border-[var(--border-strong)] flex items-center justify-center transition-colors touch-manipulation flex-shrink-0"
          title="Odebrat vlastní položku"
          aria-label={`Odebrat položku ${label}`}
        >
          <X className="w-3 h-3" aria-hidden />
        </button>
      )}
    </div>
  );
}
