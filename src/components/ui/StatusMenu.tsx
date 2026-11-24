'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

/** Fáze zakázky v pořadí dílny (DB hodnoty) + barva tečky v menu. */
type StateOption = { value: string; label: string; dot: string };
const WORKSHOP: StateOption[] = [
  { value: 'Přijato', label: 'Přijato', dot: 'bg-indigo-500' },
  { value: 'Diagnostika', label: 'Diagnostika', dot: 'bg-amber-500' },
  { value: 'Opravuje se', label: 'Opravuje se', dot: 'bg-blue-500' },
  { value: 'Seřizování', label: 'Seřizování', dot: 'bg-cyan-500' },
  { value: 'Hotovo', label: 'Hotovo', dot: 'bg-emerald-500' },
];
const FLIP_STATES: StateOption[] = [...WORKSHOP, { value: 'Na prodej', label: 'Na prodej', dot: 'bg-purple-500' }, { value: 'Prodano', label: 'Prodáno', dot: 'bg-slate-500' }];
const SERVICE_STATES: StateOption[] = [...WORKSHOP, { value: 'Předáno', label: 'Předáno', dot: 'bg-slate-500' }];

const getStatusBadgeStyle = (stav: string | null | undefined) => {
  const s = stav?.replace('Prodáno', 'Prodano') || 'Přijato';
  switch (s) {
    case 'Hotovo':
      return 'bg-emerald-100/90 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-400/70 dark:border-emerald-500/40 hover:bg-emerald-100 dark:hover:bg-emerald-500/30';
    case 'Opravuje se':
      return 'bg-blue-100/90 dark:bg-blue-500/20 text-blue-800 dark:text-blue-300 border-blue-400/70 dark:border-blue-500/40 hover:bg-blue-100 dark:hover:bg-blue-500/30';
    case 'Diagnostika':
      return 'bg-amber-100/90 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-400/70 dark:border-amber-500/40 hover:bg-amber-100 dark:hover:bg-amber-500/30';
    case 'Seřizování':
      return 'bg-cyan-100/90 dark:bg-cyan-500/20 text-cyan-800 dark:text-cyan-300 border-cyan-400/70 dark:border-cyan-500/40 hover:bg-cyan-100 dark:hover:bg-cyan-500/30';
    case 'Na prodej':
      return 'bg-purple-100/90 dark:bg-purple-500/20 text-purple-800 dark:text-purple-300 border-purple-400/70 dark:border-purple-500/40 hover:bg-purple-100 dark:hover:bg-purple-500/30';
    case 'Prodano':
    case 'Předáno':
    case 'Predano':
    case 'Odevzdáno':
    case 'Odevzdano':
      return 'bg-slate-200/90 dark:bg-slate-800/60 text-slate-700 dark:text-slate-400 border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-800/80';
    case 'Přijato':
    default:
      return 'bg-indigo-100/90 dark:bg-indigo-500/20 text-indigo-800 dark:text-indigo-300 border-indigo-400/70 dark:border-indigo-500/40 hover:bg-indigo-100 dark:hover:bg-indigo-500/30';
  }
};

const CONFIRM: Record<string, string> = {
  Hotovo: 'Dokončit zakázku? Vystaví se servisní záznam a Hub připraví návrhy postů.',
  Prodano: 'Označit hodinky jako prodané? Stáhnou se z eBay a na webu se ukážou jako prodané.',
  Předáno: 'Označit zakázku jako předanou zákazníkovi?',
  Odevzdáno: 'Označit zakázku jako předanou zákazníkovi?',
};

/**
 * Rychlá změna stavu v seznamech: odznak ve stylu Hubu + vlastní menu (místo systémového <select>).
 * Menu se vykresluje do <body> s pevnou pozicí, ať ho neořízne tabulka se scrollem; u spodního okraje se otevře nahoru.
 */
export function StatusMenu({ value, orderType, onChange, className = '' }: {
  value: string | null | undefined;
  orderType?: string | null;
  onChange: (next: string) => void;
  className?: string;
}) {
  const isFlip = orderType === 'Flip';
  const states = isFlip ? FLIP_STATES : SERVICE_STATES;
  const current = (value || 'Přijato').replace('Prodáno', 'Prodano');
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const label = states.find(s => s.value === current)?.label ?? (current === 'Prodano' ? 'Prodáno' : current);

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const h = states.length * 36 + 12;
    const up = r.bottom + h > window.innerHeight - 8 && r.top > h;
    const width = 176;
    setPos({ left: Math.min(Math.max(8, r.left + r.width / 2 - width / 2), window.innerWidth - width - 8), top: up ? r.top - 6 : r.bottom + 6, up });
  }, [open, states.length]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e.type === 'keydown') {
        const key = (e as KeyboardEvent).key;
        const items = [...(menu.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [])];
        const step = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
        if (step && items.length) {
          e.preventDefault();
          const now = items.indexOf(document.activeElement as HTMLButtonElement);
          items[now < 0 ? (step > 0 ? 0 : items.length - 1) : (now + step + items.length) % items.length].focus();
        }
        if (key !== 'Escape' && key !== 'Tab') return;
        btn.current?.focus();
      }
      if (e.type === 'pointerdown' && (menu.current?.contains(e.target as Node) || btn.current?.contains(e.target as Node))) return;
      setOpen(false);
    };
    const hide = () => setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('resize', hide);
    window.addEventListener('scroll', hide, true);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
      window.removeEventListener('resize', hide);
      window.removeEventListener('scroll', hide, true);
    };
  }, [open]);

  // Menu je v <body>, klávesnice se do něj sama nedostane.
  useEffect(() => {
    if (open && pos) (menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? menu.current?.querySelector('button'))?.focus({ preventScroll: true });
  }, [open, pos]);

  const pick = (next: string) => {
    setOpen(false);
    btn.current?.focus({ preventScroll: true });
    if (next === current) return;
    if (CONFIRM[next] && !window.confirm(CONFIRM[next])) return;
    onChange(next);
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Změnit stav zakázky"
        aria-label={`Stav: ${label}. Změnit`}
        className={`h-7 w-24 sm:w-28 px-1.5 inline-flex items-center justify-center gap-1 text-[9px] sm:text-[10px] uppercase tracking-wider font-semibold font-mono leading-none border rounded-sm cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 transition-colors touch-manipulation ${getStatusBadgeStyle(value)} ${className}`}
      >
        <span className="truncate">{label}</span>
        <ChevronDown className={`w-3 h-3 flex-shrink-0 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && pos && createPortal(
        <div
          ref={menu}
          role="menu"
          style={{ left: pos.left, top: pos.top, width: 176, transform: pos.up ? 'translateY(-100%)' : undefined }}
          className="fixed z-[100] p-1.5 bg-[var(--bg-card)] border border-[var(--border-strong)] rounded-md shadow-xl shadow-black/30 animate-in fade-in zoom-in-95 duration-100"
        >
          {states.map(s => {
            const active = s.value === current;
            // Prodáno jen z „Na prodej" (pravidlo serveru) — jinde se nenabízí jako klikatelné.
            const locked = isFlip && s.value === 'Prodano' && current !== 'Na prodej';
            return (
              <button
                key={s.value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                disabled={locked}
                onClick={() => pick(s.value)}
                className={`w-full h-9 px-2.5 flex items-center gap-2.5 rounded-sm text-left text-[10px] uppercase font-semibold tracking-[0.14em] transition-colors touch-manipulation disabled:opacity-35 disabled:cursor-not-allowed ${
                  active ? 'bg-blue-500/10 text-blue-600 dark:text-blue-300' : 'text-[var(--text-main)] hover:bg-[var(--bg-hover)]'}`}
                title={locked ? 'Prodáno jde nastavit až ze stavu Na prodej' : undefined}
              >
                <span className={`w-2 h-2 rounded-full flex-shrink-0 ${s.dot}`} aria-hidden />
                <span className="flex-1">{s.label}</span>
                {active && <Check className="w-3.5 h-3.5" aria-hidden />}
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}
