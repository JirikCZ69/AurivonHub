import { useState } from 'react';
import { Activity, ChevronDown, ChevronUp } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { hasMeasurement, type TgRecord } from '@/lib/tgRecord';

/** Měření na timegrapheru: vstup při příjmu a výstup po seřízení. */
export function TimegrapherCard({ tgIn, tgOut, phase, onPhase, onChange }: {
  tgIn: TgRecord; tgOut: TgRecord; phase: 'in' | 'out';
  onPhase: (phase: 'in' | 'out') => void;
  onChange: (pos: string, field: 'd' | 'a' | 'b', val: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const tg = phase === 'in' ? tgIn : tgOut;
  return (
    <Card className="space-y-3.5 p-4 sm:p-5">
      <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-3">
        <h2 className="text-[10px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-1.5">
          <Activity className="w-3.5 h-3.5 text-emerald-500" /> Timegrapher
        </h2>
        <button
          type="button"
          onClick={() => setShowAll(!showAll)}
          aria-expanded={showAll}
          className="text-[9px] uppercase tracking-wider font-semibold text-blue-500 dark:text-blue-400 hover:underline flex items-center gap-1"
        >
          {showAll ? 'Skrýt polohy' : 'Všech 6 poloh'} {showAll ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
      </div>

      {/* Vstupní vs. výstupní měření */}
      <div className="grid grid-cols-2 gap-1 p-0.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-sm" role="tablist" aria-label="Fáze měření">
        {([['in', 'Vstup (příjem)', tgIn], ['out', 'Výstup (po seřízení)', tgOut]] as const).map(([phase, label, rec]) => (
          <button
            key={phase}
            type="button"
            role="tab"
            aria-selected={phase === phase}
            onClick={() => onPhase(phase)}
            className={`h-7 text-[9.5px] uppercase tracking-wider font-semibold rounded-sm transition-colors flex items-center justify-center gap-1.5 touch-manipulation ${
              phase === phase ? 'bg-[var(--bg-card)] text-[var(--text-main)] shadow-sm border border-[var(--border-strong)]' : 'text-[var(--text-faint)] hover:text-[var(--text-main)]'
            }`}
          >
            {label}
            {hasMeasurement(rec) && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-label="vyplněno" />}
          </button>
        ))}
      </div>

      {/* Main Position DU (Dial Up) */}
      <div className="p-3 sm:p-3.5 bg-[var(--bg-main)] border border-[var(--border-strong)] rounded-sm">
        <span className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold block mb-2">
          Poloha DU • Číselník nahoře
        </span>
        <div className="grid grid-cols-3 gap-2 text-center">
          <div>
            <span className="text-[8px] uppercase tracking-widest text-[var(--text-faint)] font-bold block mb-1">Odchylka</span>
            <input 
              type="text" 
              value={tg.DU?.d || ''} 
              onChange={e => onChange('DU', 'd', e.target.value)}
              placeholder="—"
              inputMode="decimal"
              aria-label="Odchylka DU v s/d"
              className="w-full text-center text-base font-bold font-mono py-1.5 bg-[var(--bg-card)] border border-[var(--border-strong)] text-emerald-600 dark:text-emerald-400 focus:outline-none focus:border-emerald-500 rounded-sm"
            />
            <span className="text-[9px] font-mono text-[var(--text-muted)]">s/d</span>
          </div>
          <div>
            <span className="text-[8px] uppercase tracking-widest text-[var(--text-faint)] font-bold block mb-1">Amplituda</span>
            <input 
              type="text" 
              value={tg.DU?.a || ''} 
              onChange={e => onChange('DU', 'a', e.target.value)}
              placeholder="—"
              inputMode="decimal"
              aria-label="Amplituda DU ve stupních"
              className="w-full text-center text-base font-bold font-mono py-1.5 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm"
            />
            <span className="text-[9px] font-mono text-[var(--text-muted)]">°</span>
          </div>
          <div>
            <span className="text-[8px] uppercase tracking-widest text-[var(--text-faint)] font-bold block mb-1">Beat Error</span>
            <input 
              type="text" 
              value={tg.DU?.b || ''} 
              onChange={e => onChange('DU', 'b', e.target.value)}
              placeholder="—"
              inputMode="decimal"
              aria-label="Beat error DU v ms"
              className="w-full text-center text-base font-bold font-mono py-1.5 bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm"
            />
            <span className="text-[9px] font-mono text-[var(--text-muted)]">ms</span>
          </div>
        </div>
      </div>

      {/* Expandable 5 Swiss Positions */}
      {showAll && (
        <div className="space-y-1.5 pt-2 border-t border-[var(--border-color)]">
          <span className="text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold block">
            Referenční polohy • DD, CL, CR, CU, CD
          </span>
          {(['DD', 'CL', 'CR', 'CU', 'CD'] as const).map(pos => (
            <div key={pos} className="grid grid-cols-4 gap-2 items-center text-xs p-2 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-sm">
              <span className="font-bold font-mono text-[10px] text-[var(--text-muted)]">{pos}</span>
              <input 
                type="text" 
                value={tg[pos]?.d || ''} 
                onChange={e => onChange(pos, 'd', e.target.value)}
                inputMode="decimal"
                aria-label={`Odchylka ${pos}`}
                placeholder="s/d" 
                className="py-1 px-1.5 text-center text-xs font-mono bg-[var(--bg-card)] border border-[var(--border-strong)] text-emerald-600 dark:text-emerald-400 rounded-sm focus:outline-none"
              />
              <input 
                type="text" 
                value={tg[pos]?.a || ''} 
                onChange={e => onChange(pos, 'a', e.target.value)}
                inputMode="decimal"
                aria-label={`Amplituda ${pos}`}
                placeholder="amp °" 
                className="py-1 px-1.5 text-center text-xs font-mono bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-main)] rounded-sm focus:outline-none"
              />
              <input 
                type="text" 
                value={tg[pos]?.b || ''} 
                onChange={e => onChange(pos, 'b', e.target.value)}
                inputMode="decimal"
                aria-label={`Beat error ${pos}`}
                placeholder="beat ms" 
                className="py-1 px-1.5 text-center text-xs font-mono bg-[var(--bg-card)] border border-[var(--border-strong)] text-[var(--text-main)] rounded-sm focus:outline-none"
              />
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
