'use client';

import { CheckCircle2, AlertTriangle } from 'lucide-react';

interface QcCheck { name: string; ok: boolean; value: string; expected: string }
interface Qc { ok: boolean; checks: QcCheck[]; texts: { kind: string; text: string | null; source?: string | null; t?: number | null }[] }

const parse = (json: string | null | undefined): Qc | null => {
  try { const v = json ? JSON.parse(json) : null; return v && Array.isArray(v.checks) ? v : null; } catch { return null; }
};

const KIND: Record<string, string> = { hook: 'Úvod', caption: 'Popisek', card: 'Závěr' };

/** Šablona reelu (Servis / ASMR), konec (karta / smyčka), automatická kontrola kvality a texty ve videu. */
export function ReelQuality({ kontrola, sablona, zakonceni, disabled, onTemplate, onEnding }: {
  kontrola: string | null | undefined; sablona: string | null | undefined; zakonceni?: string | null; disabled: boolean;
  onTemplate: (t: 'servis' | 'asmr') => void; onEnding?: (e: 'card' | 'loop') => void;
}) {
  const qc = parse(kontrola);
  const current = sablona === 'asmr' ? 'asmr' : sablona === 'servis' ? 'servis' : null;
  const end = current ? (zakonceni === 'loop' ? 'loop' : 'card') : null;
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <span className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold">Šablona:</span>
        {([['servis', 'Servis', 'dynamický příběh'], ['asmr', 'ASMR', 'klidné záběry, zvuk vede']] as const).map(([id, label, desc]) => (
          <button
            key={id}
            type="button"
            disabled={disabled || current === id}
            onClick={() => onTemplate(id)}
            title={current === id ? 'Aktuální šablona videa' : `Přestříhat jako ${label} (${desc})`}
            className={`px-2 py-1 text-[10px] border rounded-sm ${current === id ? 'border-pink-500 bg-pink-500/10 text-pink-300' : 'border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] disabled:opacity-50'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {onEnding && current && (
        <div className="flex items-center gap-2">
          <span className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold">Konec:</span>
          {([['card', 'Karta', 'závěrečná karta s emblémem a hodinkami'], ['loop', 'Smyčka', 'konec plynule navazuje na začátek']] as const).map(([id, label, desc]) => (
            <button
              key={id}
              type="button"
              disabled={disabled || end === id}
              onClick={() => onEnding(id)}
              title={end === id ? 'Aktuální konec videa' : `Přestříhat: ${desc}`}
              className={`px-2 py-1 text-[10px] border rounded-sm ${end === id ? 'border-pink-500 bg-pink-500/10 text-pink-300' : 'border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] disabled:opacity-50'}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {qc && (
        <div className="border border-[var(--border-color)] p-2 space-y-1">
          <p className={`text-[10px] font-semibold flex items-center gap-1 ${qc.ok ? 'text-emerald-500' : 'text-amber-500'}`}>
            {qc.ok ? <CheckCircle2 className="w-3.5 h-3.5" aria-hidden /> : <AlertTriangle className="w-3.5 h-3.5" aria-hidden />}
            {qc.ok ? 'Kontrola kvality v pořádku' : 'Kontrola kvality něco našla'}
          </p>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-0.5">
            {qc.checks.map(c => (
              <li key={c.name} className={`text-[9.5px] ${c.ok ? 'text-[var(--text-muted)]' : 'text-amber-500'}`} title={`Očekáváno: ${c.expected}`}>
                {c.ok ? '✓' : '✗'} {c.name}: <span className="font-mono">{c.value}</span>
              </li>
            ))}
          </ul>
          {qc.texts.length > 0 && (
            <div className="pt-1 border-t border-[var(--border-color)]">
              <p className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-0.5">Texty ve videu</p>
              <ul className="space-y-0.5">
                {qc.texts.map((t, i) => (
                  <li key={i} className="text-[9.5px] text-[var(--text-muted)]">
                    <span className="text-[var(--text-faint)]">{KIND[t.kind] ?? t.kind}{t.t != null ? ` ${t.t.toFixed(0)} s` : ''}:</span> {t.text}
                    {t.source === 'ai' && <span className="ml-1 text-amber-500">(popis od Gemini — zkontrolujte)</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
