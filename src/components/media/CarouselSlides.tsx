'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useDialog } from '@/components/ui/useDialog';
import { RefreshCw, X, ChevronLeft, ChevronRight } from 'lucide-react';

interface Options { cover: boolean; title: string; subtitle: string; end: boolean }
interface CJ { photoIds?: number[]; options?: Options; slides?: string[]; slides_for?: string }

const parse = (json: string | null | undefined): CJ => {
  try { const v = json ? JSON.parse(json) : null; return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
};

/**
 * Náhled slidů carouselu přesně tak, jak půjdou na Instagram (4:5), a jejich nastavení:
 * text na první fotce, závěrečný slide. V lightboxu umožňuje přepínání šipkami i swipe na telefonu.
 */
export function CarouselSlides({ asset, editable, onUpdated }: {
  asset: { id: number; kandidati_json?: string | null };
  editable: boolean;
  onUpdated: (asset: unknown) => void;
}) {
  const cj = parse(asset.kandidati_json);
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false);
  const slides = cj.slides || [];
  const totalSlides = slides.length;
  const valid = totalSlides > 0 && !!cj.photoIds?.length && cj.slides_for === cj.photoIds.join(',');

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<Options | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const tried = useRef<string | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const opts = draft ?? cj.options ?? null;
  const changed = !!draft && JSON.stringify(draft) !== JSON.stringify(cj.options);

  const currentSlide = lightboxIndex !== null && slides[lightboxIndex] ? slides[lightboxIndex] : null;

  const nextSlide = useCallback(() => {
    if (totalSlides <= 1) return;
    setLightboxIndex(prev => (prev !== null ? (prev + 1) % totalSlides : null));
  }, [totalSlides]);

  const prevSlide = useCallback(() => {
    if (totalSlides <= 1) return;
    setLightboxIndex(prev => (prev !== null ? (prev - 1 + totalSlides) % totalSlides : null));
  }, [totalSlides]);

  const closeLightbox = useCallback(() => {
    setLightboxIndex(null);
  }, []);

  const dialogRef = useDialog(currentSlide !== null && mounted, closeLightbox);

  // Klávesové zkratky: šipky vlevo/vpravo a Escape
  useEffect(() => {
    if (lightboxIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        nextSlide();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        prevSlide();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeLightbox();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxIndex, nextSlide, prevSlide, closeLightbox]);

  // Dotyková gesta (Swipe) pro telefon
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      touchStartRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
      };
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current || e.changedTouches.length === 0) return;
    const deltaX = e.changedTouches[0].clientX - touchStartRef.current.x;
    const deltaY = e.changedTouches[0].clientY - touchStartRef.current.y;
    touchStartRef.current = null;

    if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 35) {
      if (deltaX < 0) {
        nextSlide();
      } else {
        prevSlide();
      }
    } else if (deltaY > 80 && Math.abs(deltaY) > Math.abs(deltaX)) {
      closeLightbox();
    }
  };

  const render = async (options?: Options) => {
    setBusy(true); setErr(null);
    try {
      const res = await fetch('/api/media/carousel', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetId: asset.id, ...(options ? { options } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.asset) throw new Error(data.error || 'Slidy se nepodařilo vyrobit');
      setDraft(null);
      onUpdated(data.asset);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Slidy se nepodařilo vyrobit');
    } finally { setBusy(false); }
  };

  // Slidy chybí (nový post / změněný výběr fotek) → vyrobit, jednou pro každý výběr.
  const key = `${asset.id}:${cj.photoIds?.join(',') ?? 'vse'}`;
  useEffect(() => {
    if (valid || busy || tried.current === key) return;
    tried.current = key;
    void render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, valid]);

  const set = (patch: Partial<Options>) => opts && setDraft({ ...opts, ...patch });
  const input = 'w-full h-8 px-2.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-purple-500 rounded-sm disabled:opacity-50';

  return (
    <div className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold">Takhle půjde na Instagram</span>
        <span className="text-[10px] text-[var(--text-faint)]">
          {busy ? 'Připravuji slidy…' : valid ? `${totalSlides} slidů · 4:5` : ''}
        </span>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1 snap-x no-scrollbar">
        {valid && !busy ? slides.map((u, i) => (
          <button key={u} type="button" onClick={() => setLightboxIndex(i)} title="Zvětšit a prohlížet"
            className="relative flex-shrink-0 w-[132px] aspect-[4/5] border border-[var(--border-strong)] overflow-hidden snap-start bg-black hover:border-blue-500 transition-colors">
            <img src={u} alt={`Slide ${i + 1}`} className="w-full h-full object-cover" loading="lazy" />
            <span className="absolute top-1 left-1 px-1 bg-black/70 text-[9px] font-mono text-white">{i + 1}</span>
          </button>
        )) : (
          <div className="w-full h-[165px] border border-dashed border-[var(--border-color)] flex items-center justify-center gap-2 text-[10.5px] text-[var(--text-faint)]">
            {busy ? <><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Ořez na hodinky, sjednocení barev…</> : 'Slidy zatím nejsou'}
          </div>
        )}
      </div>

      {opts && editable && (
        <div className="space-y-2 p-2.5 border border-[var(--border-color)]">
          <label className="flex items-center gap-2 text-[11px] text-[var(--text-main)] cursor-pointer">
            <input type="checkbox" checked={opts.cover} disabled={busy} onChange={e => set({ cover: e.target.checked })} className="accent-purple-500" />
            Text na první fotce
          </label>
          {opts.cover && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pl-5">
              <input value={opts.title} maxLength={40} disabled={busy} onChange={e => set({ title: e.target.value })}
                placeholder="Název hodinek" aria-label="Název na první fotce" className={input} />
              <input value={opts.subtitle} maxLength={60} disabled={busy} onChange={e => set({ subtitle: e.target.value })}
                placeholder="Podtitul" aria-label="Druhý řádek na první fotce" className={input} />
            </div>
          )}
          <label className="flex items-center gap-2 text-[11px] text-[var(--text-main)] cursor-pointer">
            <input type="checkbox" checked={opts.end} disabled={busy} onChange={e => set({ end: e.target.checked })} className="accent-purple-500" />
            Závěrečný slide Aurivon („odkaz v biu“)
          </label>
          {changed && (
            <div className="flex items-center gap-2 pt-1">
              <button type="button" disabled={busy} onClick={() => render(draft!)}
                className="h-8 px-3 bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-[10px] font-semibold uppercase tracking-wider rounded-sm">
                Použít
              </button>
              <button type="button" disabled={busy} onClick={() => setDraft(null)}
                className="h-8 px-3 border border-[var(--border-color)] text-[var(--text-muted)] text-[10px] uppercase tracking-wider rounded-sm">
                Zrušit
              </button>
            </div>
          )}
        </div>
      )}

      {err && <p role="alert" className="text-[10.5px] text-amber-600 dark:text-amber-300">{err}{' '}
        <button type="button" onClick={() => render()} className="underline">Zkusit znovu</button></p>}

      {/* FULLSCREEN LIGHTBOX S PŘEPÍNÁNÍM ŠIPKAMI A SWIPE NA TELEFONU */}
      {mounted && currentSlide && lightboxIndex !== null && createPortal(
        <div
          ref={dialogRef} role="dialog" aria-modal="true" aria-label="Prohlížení slidů" tabIndex={-1} className="dark outline-none fixed inset-0 z-[999999] bg-black/95 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 select-none animate-in fade-in duration-150 overflow-hidden"
          style={{
            paddingLeft: 'var(--sal)',
            paddingRight: 'var(--sar)',
          }}
          onClick={closeLightbox}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          {/* Horní lišta: Počítadlo a Zavřít */}
          <div 
            className="absolute flex items-center justify-between pointer-events-none z-30"
            style={{
              top: 'max(0.75rem, env(safe-area-inset-top, 0.75rem))',
              left: 'max(1rem, env(safe-area-inset-left, 1rem))',
              right: 'max(1rem, env(safe-area-inset-right, 1rem))',
            }}
          >
            <span className="px-2.5 py-1 bg-black/75 border border-white/15 text-[11px] font-mono text-white/95 rounded-sm shadow-md">
              {lightboxIndex + 1} / {totalSlides}
            </span>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); closeLightbox(); }}
              aria-label="Zavřít"
              className="pointer-events-auto h-9 w-9 flex items-center justify-center bg-black/75 hover:bg-black/90 border border-white/15 text-white/90 hover:text-white rounded-sm transition-colors touch-manipulation shadow-md"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Šipka Vlevo (Předchozí foto) */}
          {totalSlides > 1 && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); prevSlide(); }}
              aria-label="Předchozí fotka"
              className="absolute top-1/2 -translate-y-1/2 h-11 w-11 flex items-center justify-center bg-black/70 hover:bg-black/90 border border-white/20 text-white rounded-full transition-all z-30 touch-manipulation shadow-lg"
              style={{
                left: 'max(0.75rem, env(safe-area-inset-left, 0.75rem))',
              }}
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
          )}

          {/* Zobrazený Slide */}
          <div
            className="relative max-h-[85vh] max-w-[92vw] sm:max-w-[80vw] flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              key={currentSlide}
              src={currentSlide}
              alt={`Slide ${lightboxIndex + 1}`}
              className="max-h-[82vh] max-w-full object-contain shadow-2xl transition-all duration-150 animate-in fade-in"
              draggable={false}
            />
          </div>

          {/* Šipka Vpravo (Další foto) */}
          {totalSlides > 1 && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); nextSlide(); }}
              aria-label="Další fotka"
              className="absolute top-1/2 -translate-y-1/2 h-11 w-11 flex items-center justify-center bg-black/70 hover:bg-black/90 border border-white/20 text-white rounded-full transition-all z-30 touch-manipulation shadow-lg"
              style={{
                right: 'max(0.75rem, env(safe-area-inset-right, 0.75rem))',
              }}
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          )}

          {/* Spodní body / tečky pro přímý skok */}
          {totalSlides > 1 && (
            <div
              className="absolute left-1/2 -translate-x-1/2 flex items-center gap-1.5 z-30 bg-black/75 px-3 py-1.5 rounded-full border border-white/15 shadow-md"
              style={{
                bottom: 'max(0.75rem, env(safe-area-inset-bottom, 0.75rem))',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {slides.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setLightboxIndex(idx)}
                  aria-label={`Přejít na slide ${idx + 1}`}
                  className={`h-2 rounded-full transition-all touch-manipulation ${
                    idx === lightboxIndex
                      ? 'w-6 bg-blue-400'
                      : 'w-2 bg-white/35 hover:bg-white/70'
                  }`}
                />
              ))}
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
