'use client';

import { useState, useEffect, useCallback, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Trash2, X, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import { Card } from './ui/Card';

type PhotoItem = {
  id: number;
  url_cesta: string;
  orderIndex: number;
  typ: string | null;
};

type Props = {
  orderId: number;
};

const ROLE_LABELS: Record<string, string> = {
  titulni: 'Titulní foto',
  cifernik: 'Ciferník',
  strojek: 'Strojek',
  dynko: 'Dýnko',
  detail: 'Detail',
};

export function PhotoGallery({ orderId }: Props) {
  // Portál lze vykreslit až na klientu (bez setState v efektu).
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false);
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lightboxIndex, setLightboxIndexRaw] = useState<number | null>(null);

  // Zoom and Pan state
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [pinchDist, setPinchDist] = useState<number | null>(null);

  // Touch swipe support for mobile
  const [touchStart, setTouchStart] = useState<number | null>(null);
  const [touchEnd, setTouchEnd] = useState<number | null>(null);

  // Změna fotky v lightboxu vždy resetuje zoom a posun (dřív to dělal efekt → kaskádové rendery).
  const setLightboxIndex = useCallback((next: number | null | ((prev: number | null) => number | null)) => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setIsDragging(false);
    setLightboxIndexRaw(next);
  }, []);

  const loadPhotos = useCallback(async () => {
    try {
      const res = await fetch(`/api/orders/${orderId}/photos`);
      if (res.ok) {
        const data = await res.json();
        setPhotos(data.photos || []);
      } else {
        setError('Nepodařilo se načíst fotografie');
      }
    } catch {
      setError('Chyba spojení při načítání fotek');
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    // Načtení dat při mountu; setState proběhne až po await fetch (ne synchronně v efektu).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadPhotos();
  }, [loadPhotos]);

  const handleDelete = async (photoId: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('Opravdu chcete tuto fotografii smazat?')) return;
    try {
      const res = await fetch(`/api/orders/${orderId}/photos?photoId=${photoId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setPhotos((prev) => prev.filter((p) => p.id !== photoId));
        if (lightboxIndex !== null) setLightboxIndex(null);
      } else {
        alert('Smazání fotografie selhalo');
      }
    } catch {
      alert('Chyba spojení při mazání');
    }
  };

  const handleZoomIn = () => {
    setZoom((prev) => Math.min(4, Number((prev + 0.5).toFixed(1))));
  };

  const handleZoomOut = () => {
    setZoom((prev) => {
      const next = Math.max(1, Number((prev - 0.5).toFixed(1)));
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const handleResetZoom = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  // Lock body scroll and handle keyboard when lightbox is open
  useEffect(() => {
    if (lightboxIndex === null) return;

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxIndex(null);
      } else if (e.key === 'ArrowRight' && photos.length > 0 && zoom === 1) {
        setLightboxIndex((prev) => (prev !== null ? (prev + 1) % photos.length : null));
      } else if (e.key === 'ArrowLeft' && photos.length > 0 && zoom === 1) {
        setLightboxIndex((prev) => (prev !== null ? (prev - 1 + photos.length) % photos.length : null));
      } else if (e.key === '+' || e.key === '=') {
        handleZoomIn();
      } else if (e.key === '-' || e.key === '_') {
        handleZoomOut();
      } else if (e.key === '0') {
        handleResetZoom();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [lightboxIndex, photos.length, zoom, setLightboxIndex]);

  const handleDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (zoom > 1) {
      handleResetZoom();
    } else {
      setZoom(2.5);
    }
  };

  // Mouse drag & wheel handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (zoom <= 1) return;
    e.preventDefault();
    setIsDragging(true);
    setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || zoom <= 1) return;
    e.preventDefault();
    setPan({
      x: e.clientX - dragStart.x,
      y: e.clientY - dragStart.y,
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    if (e.deltaY < 0) {
      setZoom((prev) => Math.min(4, Number((prev + 0.25).toFixed(2))));
    } else {
      setZoom((prev) => {
        const next = Math.max(1, Number((prev - 0.25).toFixed(2)));
        if (next === 1) setPan({ x: 0, y: 0 });
        return next;
      });
    }
  };

  // Touch handlers for mobile (swipe or pinch-to-zoom / pan)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      setPinchDist(dist);
    } else if (e.touches.length === 1) {
      if (zoom > 1) {
        setIsDragging(true);
        setDragStart({ x: e.touches[0].clientX - pan.x, y: e.touches[0].clientY - pan.y });
      } else {
        setTouchEnd(null);
        setTouchStart(e.targetTouches[0].clientX);
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchDist !== null) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const diff = dist - pinchDist;
      setZoom((prev) => {
        const newZoom = Math.min(4, Math.max(1, prev + diff * 0.01));
        if (newZoom === 1) setPan({ x: 0, y: 0 });
        return Number(newZoom.toFixed(2));
      });
      setPinchDist(dist);
    } else if (e.touches.length === 1) {
      if (zoom > 1 && isDragging) {
        setPan({
          x: e.touches[0].clientX - dragStart.x,
          y: e.touches[0].clientY - dragStart.y,
        });
      } else {
        setTouchEnd(e.targetTouches[0].clientX);
      }
    }
  };

  const handleTouchEnd = () => {
    setPinchDist(null);
    setIsDragging(false);
    if (zoom === 1 && touchStart && touchEnd) {
      const distance = touchStart - touchEnd;
      if (distance > 50 && photos.length > 0) {
        setLightboxIndex((prev) => (prev !== null ? (prev + 1) % photos.length : null));
      } else if (distance < -50 && photos.length > 0) {
        setLightboxIndex((prev) => (prev !== null ? (prev - 1 + photos.length) % photos.length : null));
      }
    }
  };

  return (
    <>
      <Card className="p-3 sm:p-4 md:p-5 space-y-3">
        {/* Gallery Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2.5">
          <div className="flex items-center gap-2">
            <Camera className="w-3.5 h-3.5 text-blue-500 dark:text-blue-400 flex-shrink-0" />
            <h2 className="text-[10px] sm:text-[10.5px] font-bold uppercase tracking-widest text-[var(--text-main)]">
              Fotografie zakázky
            </h2>
          </div>
          <span className="text-[9.5px] sm:text-[10px] font-mono px-2 py-0.5 rounded-sm bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-muted)]">
            {photos.length} {photos.length === 1 ? 'snímek' : photos.length < 5 && photos.length > 0 ? 'snímky' : 'snímků'}
          </span>
        </div>

        {error && (
          <div className="p-2.5 text-xs bg-red-500/10 border border-red-500/30 text-red-500 dark:text-red-400 rounded-sm">
            {error}
          </div>
        )}

        {/* Gallery Grid */}
        {loading ? (
          <div className="py-8 text-center text-[10px] uppercase tracking-widest text-[var(--text-faint)]">
            Načítám fotografie...
          </div>
        ) : photos.length === 0 ? (
          <div className="py-8 px-4 text-center border border-dashed border-[var(--border-color)] rounded-sm bg-[var(--bg-main)]/50">
            <Camera className="w-6 h-6 text-[var(--text-faint)] mx-auto mb-2 opacity-50" />
            <p className="text-[10.5px] uppercase tracking-wider text-[var(--text-muted)] font-medium">
              Zatím žádné fotografie
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 xs:grid-cols-3 sm:grid-cols-3 md:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3 gap-2 sm:gap-2.5">
            {photos.map((photo, idx) => (
              <div
                key={photo.id}
                onClick={() => setLightboxIndex(idx)}
                className="group relative aspect-square overflow-hidden rounded-sm border border-[var(--border-strong)] bg-zinc-950 cursor-pointer shadow-sm hover:border-blue-500/60 transition-all touch-manipulation"
              >
                <img
                  src={photo.url_cesta}
                  alt={`Snímek #${idx + 1}`}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 select-none"
                  loading="lazy"
                />

                {/* Index badge */}
                <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 bg-black/75 backdrop-blur-sm text-[8px] sm:text-[8.5px] font-mono text-zinc-300 border border-white/10 rounded-sm pointer-events-none">
                  #{idx + 1}
                </span>

                {/* Role tag */}
                {photo.typ && ROLE_LABELS[photo.typ] && (
                  <span className="absolute bottom-1.5 left-1.5 max-w-[85%] truncate px-1.5 py-0.5 bg-black/75 backdrop-blur-sm text-[7.5px] sm:text-[8px] uppercase tracking-wider font-semibold text-zinc-300 border border-white/10 rounded-sm pointer-events-none">
                    {ROLE_LABELS[photo.typ]}
                  </span>
                )}

                {/* Hover / touch delete button */}
                <div className="absolute top-1.5 right-1.5 z-10 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                  <button
                    type="button"
                    onClick={(e) => handleDelete(photo.id, e)}
                    className="p-1 sm:p-1.5 bg-black/70 hover:bg-red-600 text-white rounded-sm transition-colors shadow-sm"
                    title="Smazat snímek"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Luxury Fullscreen Lightbox Modal (Mounted to body for true 100vw x 100vh with Macro Zoom & Pan) */}
      {mounted && lightboxIndex !== null && photos[lightboxIndex] && createPortal(
        <div
          className="fixed inset-0 z-[999999] bg-black/95 backdrop-blur-xl flex items-center justify-center select-none animate-in fade-in duration-150 overflow-hidden"
          onClick={() => {
            if (zoom === 1) setLightboxIndex(null);
          }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          {/* LEFT SIDE HUD: Counter, Role, Precision Zoom (+, %, -, Reset), Previous Arrow */}
          <div
            className="absolute top-1/2 -translate-y-1/2 flex flex-col items-center gap-2 sm:gap-2.5 z-50 pointer-events-auto"
            style={{
              left: 'max(0.75rem, env(safe-area-inset-left, 0.75rem))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Index Badge */}
            <span className="font-mono text-[9px] sm:text-[10px] text-zinc-300 font-semibold bg-black/60 px-2 py-1 rounded-full border border-white/15 backdrop-blur-md shadow-2xl select-none">
              {lightboxIndex + 1}/{photos.length}
            </span>

            {/* Role Tag (if available) */}
            {photos[lightboxIndex].typ && ROLE_LABELS[photos[lightboxIndex].typ!] && (
              <span className="text-[8px] sm:text-[8.5px] uppercase tracking-wider px-2 py-0.5 bg-black/60 rounded-full text-zinc-300 border border-white/15 backdrop-blur-md font-medium text-center max-w-[85px] truncate shadow-2xl select-none">
                {ROLE_LABELS[photos[lightboxIndex].typ!]}
              </span>
            )}

            {/* Vertical Precision Zoom Dock */}
            <div className="flex flex-col items-center bg-black/65 backdrop-blur-md rounded-full p-1 border border-white/20 shadow-2xl">
              <button
                type="button"
                onClick={handleZoomIn}
                disabled={zoom >= 4}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-white hover:bg-white/20 active:bg-white/30 disabled:opacity-30 transition-colors touch-manipulation cursor-pointer"
                title="Přiblížit (+)"
              >
                <ZoomIn className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </button>
              <button
                type="button"
                onClick={handleResetZoom}
                className="py-1 px-1 text-[9px] sm:text-[10px] font-mono text-zinc-300 hover:text-white font-semibold transition-colors touch-manipulation cursor-pointer select-none"
                title="Resetovat přiblížení"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={handleZoomOut}
                disabled={zoom <= 1}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-white hover:bg-white/20 active:bg-white/30 disabled:opacity-30 transition-colors touch-manipulation cursor-pointer"
                title="Oddálit (-)"
              >
                <ZoomOut className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </button>
              {zoom > 1 && (
                <button
                  type="button"
                  onClick={handleResetZoom}
                  className="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-blue-400 hover:bg-white/20 active:bg-white/30 transition-colors touch-manipulation border-t border-white/15 mt-0.5 cursor-pointer"
                  title="Reset 1:1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Previous Arrow (Only shown when not zoomed in) */}
            {photos.length > 1 && zoom === 1 && (
              <button
                type="button"
                onClick={() => setLightboxIndex((prev) => (prev !== null ? (prev - 1 + photos.length) % photos.length : null))}
                className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/65 hover:bg-black/90 active:bg-white/20 text-white flex items-center justify-center border border-white/20 backdrop-blur-md shadow-2xl transition-all hover:scale-105 active:scale-95 touch-manipulation cursor-pointer mt-1"
                title="Předchozí foto (Šipka vlevo)"
              >
                <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6" />
              </button>
            )}
          </div>

          {/* RIGHT SIDE HUD: Close [X], Delete [Trash], Next Arrow */}
          <div
            className="absolute top-1/2 -translate-y-1/2 flex flex-col items-center gap-2.5 sm:gap-3 z-50 pointer-events-auto"
            style={{
              right: 'max(0.75rem, env(safe-area-inset-right, 0.75rem))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Big Luxury Close Cross */}
            <button
              type="button"
              onClick={() => setLightboxIndex(null)}
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/20 hover:bg-white/35 active:bg-white/50 text-white flex items-center justify-center border border-white/30 backdrop-blur-md transition-all shadow-2xl hover:scale-105 active:scale-95 touch-manipulation cursor-pointer"
              title="Zavřít galerii (Esc)"
            >
              <X className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={2.5} />
            </button>

            {/* Delete Photo Button */}
            <button
              type="button"
              onClick={(e) => handleDelete(photos[lightboxIndex].id, e)}
              className="w-8 h-8 sm:w-9 sm:h-9 bg-red-600/80 hover:bg-red-600 active:bg-red-700 text-white rounded-full flex items-center justify-center shadow-2xl border border-red-500/40 backdrop-blur-md transition-all hover:scale-105 active:scale-95 touch-manipulation cursor-pointer"
              title="Smazat snímek"
            >
              <Trash2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>

            {/* Next Arrow (Only shown when not zoomed in) */}
            {photos.length > 1 && zoom === 1 && (
              <button
                type="button"
                onClick={() => setLightboxIndex((prev) => (prev !== null ? (prev + 1) % photos.length : null))}
                className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/65 hover:bg-black/90 active:bg-white/20 text-white flex items-center justify-center border border-white/20 backdrop-blur-md shadow-2xl transition-all hover:scale-105 active:scale-95 touch-manipulation cursor-pointer mt-1"
                title="Další foto (Šipka vpravo)"
              >
                <ChevronRight className="w-5 h-5 sm:w-6 sm:h-6" />
              </button>
            )}
          </div>

          {/* FULLSCREEN PHOTO VIEWPORT (Maximum area, zero margins, no top bar, no bottom bar) */}
          <div
            className="w-full h-full flex items-center justify-center overflow-hidden p-0 relative"
            style={{
              paddingLeft: 'env(safe-area-inset-left, 0px)',
              paddingRight: 'env(safe-area-inset-right, 0px)',
              paddingTop: 'env(safe-area-inset-top, 0px)',
              paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            }}
            onWheel={handleWheel}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
          >
            <img
              src={photos[lightboxIndex].url_cesta}
              alt={`Foto ${lightboxIndex + 1}`}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={handleDoubleClick}
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                cursor: zoom > 1 ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in',
                transition: isDragging ? 'none' : 'transform 0.15s cubic-bezier(0.2, 0, 0.2, 1)',
                transformOrigin: 'center center',
              }}
              className="max-h-full max-w-full w-auto h-auto object-contain select-none"
              draggable={false}
            />
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
