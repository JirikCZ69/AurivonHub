'use client';
import { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';

const popover = 'absolute z-40 bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-2xl shadow-black/40';

/** ⓘ — nápověda na klepnutí (na telefonu nejde najet myší), zavře ji Esc nebo klik mimo. */
export function InfoTip({ label: aria, children, align = 'left', small = false }: { label: string; children: React.ReactNode; align?: 'left' | 'right'; small?: boolean }) {
  const [open, setOpen] = useState(false);
  const size = small ? 'w-5 h-5' : 'w-6 h-6';
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  }, [open]);
  return (
    <div ref={ref} className="relative inline-flex">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label={aria}
        className={`${size} inline-flex items-center justify-center touch-manipulation transition-colors ${open ? 'text-blue-400' : 'text-[var(--text-faint)] hover:text-[var(--text-main)]'}`}>
        <Info className={small ? 'w-3 h-3' : 'w-3.5 h-3.5'} aria-hidden />
      </button>
      {open && (
        <div role="note" className={`${popover} top-full mt-1 ${align === 'right' ? 'right-0' : 'left-0'} w-72 max-w-[calc(100vw-2rem)] p-3 text-[11px] leading-relaxed text-[var(--text-muted)] space-y-1.5`}>
          {children}
        </div>
      )}
    </div>
  );
}

