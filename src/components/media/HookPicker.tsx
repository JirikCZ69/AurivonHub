'use client';

import { useEffect, useRef } from 'react';
import { Bot, Cpu } from 'lucide-react';

/** Hook z fáze 2 (viz src/lib/videoAI.ts → ReelHook). */
interface ReelHook {
  clip: string | null; score: number; score_local: number; reason: string; text: string | null;
  source: 'gemini' | 'local'; co?: string | null; start_sec: number;
}
interface StoredHooks { hooks: ReelHook[]; source: 'gemini' | 'local'; note: string | null }
/** Starý formát (střihač bez Studia): pole { label, score }. */
interface LegacyHook { label: string; score: number }

export function parseHooks(json: string | null | undefined): { stored: StoredHooks | null; legacy: LegacyHook[] } {
  try {
    const v = json ? JSON.parse(json) : null;
    if (v && !Array.isArray(v) && Array.isArray(v.hooks)) return { stored: v, legacy: [] };
    if (Array.isArray(v)) return { stored: null, legacy: v };
  } catch { /* poškozené */ }
  return { stored: null, legacy: [] };
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Náhled ve smyčce; hraje jen když je vidět a uživatel si nevypnul animace. */
function HookClip({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) el.play().catch(() => { /* prohlížeč přehrání nepovolil, zůstane první snímek */ });
      else el.pause();
    }, { threshold: 0.25 });
    observer.observe(el);
    return () => observer.disconnect();
  }, [src]);
  return <video ref={ref} src={src} className="absolute inset-0 w-full h-full object-cover" muted loop playsInline preload="metadata" />;
}

/**
 * 3 kandidáti na úvodní záběr: náhled ve smyčce, skóre, důvod, návrh textu.
 * Klik = výběr úvodu (video se přestříhá až tlačítkem v editoru reelu). current = úvod v hotovém videu.
 */
export function HookPicker({ json, selected, current = null, disabled, onPick }: {
  json: string | null | undefined; selected: number; current?: number | null; disabled: boolean; onPick: (index: number) => void;
}) {
  const { stored, legacy } = parseHooks(json);

  if (!stored) {
    if (!legacy.length) {
      return (
        <p className="text-[10.5px] text-[var(--text-faint)] p-2.5 border border-dashed border-[var(--border-color)]">
          Kandidáti na úvodní záběr se najdou při prvním střihu (z natáčení ve Studiu).
        </p>
      );
    }
    return (
      <div className="space-y-1.5">
        {legacy.slice(0, 5).map((c, idx) => (
          <button key={idx} type="button" disabled={disabled} onClick={() => onPick(idx)}
            className={`w-full p-2.5 text-left border text-xs flex items-center justify-between ${idx === selected ? 'bg-pink-500/10 border-pink-500/50 text-pink-300 font-semibold' : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)]'}`}>
            <span className="truncate pr-2">{c.label}</span>
            <span className="font-mono text-[10px] text-zinc-400 flex-shrink-0">{c.score}</span>
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        {stored.hooks.map((h, idx) => {
          const active = idx === selected;
          return (
            <button
              key={idx}
              type="button"
              disabled={disabled}
              onClick={() => onPick(idx)}
              title={idx === current ? 'Tenhle úvod je v aktuálním videu' : 'Vybrat tenhle úvod'}
              className={`min-w-0 text-left border rounded-sm overflow-hidden transition-colors disabled:opacity-60 ${active ? 'border-pink-500 ring-1 ring-pink-500/60' : 'border-[var(--border-color)] hover:border-pink-500/50'}`}
            >
              <div className="relative h-28 sm:h-32 bg-black">
                {h.clip ? (
                  <HookClip src={`/api/media/video?path=${encodeURIComponent(h.clip)}`} />
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center text-[9px] text-zinc-500">bez náhledu</span>
                )}
                <span className="absolute top-1 left-1 px-1 py-0.5 bg-black/75 text-[9px] font-mono text-white rounded">#{idx + 1} · {h.score}</span>
                {idx === current && <span className="absolute bottom-1 left-1 px-1 py-0.5 bg-black/75 text-[8px] uppercase tracking-wider text-white rounded">Ve videu</span>}
                {active && idx !== current && <span className="absolute bottom-1 left-1 px-1 py-0.5 bg-pink-600 text-[8px] uppercase tracking-wider text-white rounded">Vybráno</span>}
              </div>
              <div className="p-1.5 h-[5.25rem] flex flex-col gap-0.5 overflow-hidden" title={h.reason}>
                {h.text && <p className="text-[10px] font-semibold text-[var(--text-main)] leading-tight line-clamp-2">„{h.text}“</p>}
                <p className="text-[9px] text-[var(--text-muted)] leading-snug line-clamp-2 flex-1 min-h-0">{h.reason}</p>
                <p className="text-[8.5px] text-[var(--text-faint)] font-mono flex items-center gap-1">
                  {h.source === 'gemini' ? <Bot className="w-2.5 h-2.5" aria-hidden /> : <Cpu className="w-2.5 h-2.5" aria-hidden />}
                  {h.source === 'gemini' ? 'Gemini' : 'lokálně'} · {fmt(h.start_sec)}
                </p>
              </div>
            </button>
          );
        })}
      </div>
      <p className="text-[9.5px] text-[var(--text-faint)] truncate h-4" title={stored.note ?? undefined}>{stored.note ?? ''}</p>
    </div>
  );
}
