'use client';

import { useState, useEffect, useCallback, useSyncExternalStore, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useDialog } from '@/components/ui/useDialog';
import { Camera, Trash2, X, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, RotateCcw, UploadCloud, Plus, Loader2, CheckCircle2 } from 'lucide-react';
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

  // Upload and Drag & Drop state
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const handleUploadFiles = async (files: FileList | File[]) => {
    const fileArray = Array.from(files).filter(
      (f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)
    );
    if (fileArray.length === 0) return;

    if (photos.length + fileArray.length > 40) {
      setError(`Zakázka může mít nejvýše 40 fotek (teď ${photos.length}, vybráno ${fileArray.length}).`);
      return;
    }

    const oversized = fileArray.filter((f) => f.size > 40 * 1024 * 1024);
    if (oversized.length > 0) {
      setError(`Snímek ${oversized.map((f) => f.name).join(', ')} přesahuje limit 40 MB.`);
      return;
    }

    setUploading(true);
    setError('');
    setSuccessMsg(null);
    setUploadProgress(
      `Nahrávám ${fileArray.length} ${fileArray.length === 1 ? 'snímek' : fileArray.length < 5 ? 'snímky' : 'snímků'}...`
    );

    try {
      const formData = new FormData();
      for (const file of fileArray) {
        formData.append('files', file);
      }

      const res = await fetch(`/api/orders/${orderId}/photos`, {
        method: 'POST',
        body: formData,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Nahrání fotografií selhalo');
      }

      await loadPhotos();
      setSuccessMsg(
        `Úspěšně nahráno: ${fileArray.length} ${
          fileArray.length === 1 ? 'nový snímek' : fileArray.length < 5 ? 'nové snímky' : 'nových snímků'
        }`
      );
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Nahrávání fotografií selhalo';
      setError(message);
    } finally {
      setUploading(false);
      setUploadProgress(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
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
  const dialogRef = useDialog(mounted && lightboxIndex !== null, () => setLightboxIndex(null));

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
      <input
        id="photo-gallery-file-input"
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,.heic,.heif"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            handleUploadFiles(e.target.files);
          }
        }}
        className="hidden"
      />

      <div
        id="order-photo-gallery"
        className="relative"
        onDragOver={(e: React.DragEvent) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragOver(true);
        }}
        onDragEnter={(e: React.DragEvent) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragOver(true);
        }}
        onDragLeave={(e: React.DragEvent) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragOver(false);
        }}
        onDrop={(e: React.DragEvent) => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragOver(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            handleUploadFiles(e.dataTransfer.files);
          }
        }}
      >
        <Card
          className={`p-3 sm:p-4 md:p-5 space-y-3 transition-colors ${
            isDragOver ? 'border-blue-500 bg-blue-500/5' : ''
          }`}
        >
        {/* Drag & Drop Visual Overlay */}
        {isDragOver && (
          <div className="absolute inset-0 z-30 bg-blue-600/10 border-2 border-dashed border-blue-500 rounded-sm flex flex-col items-center justify-center backdrop-blur-sm pointer-events-none animate-in fade-in duration-100">
            <UploadCloud className="w-9 h-9 text-blue-500 mb-1.5 animate-bounce" />
            <p className="text-xs font-bold uppercase tracking-wider text-blue-500">
              Přetáhněte fotografie sem pro nahrání
            </p>
          </div>
        )}

        {/* Gallery Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2.5 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Camera className="w-3.5 h-3.5 text-blue-500 dark:text-blue-400 flex-shrink-0" />
            <h2 className="text-[10px] sm:text-[10.5px] font-bold uppercase tracking-widest text-[var(--text-main)] truncate">
              Fotografie zakázky
            </h2>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <span className="text-[9.5px] sm:text-[10px] font-mono px-2 py-0.5 rounded-sm bg-[var(--bg-main)] border border-[var(--border-color)] text-[var(--text-muted)]">
              {photos.length} {photos.length === 1 ? 'snímek' : photos.length < 5 && photos.length > 0 ? 'snímky' : 'snímků'}
            </span>
            <button
              id="photo-gallery-upload-btn"
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="h-6 sm:h-7 px-2.5 bg-blue-600 hover:bg-blue-500 active:bg-blue-700 disabled:opacity-50 text-white text-[9.5px] sm:text-[10px] font-semibold uppercase tracking-wider rounded-sm flex items-center gap-1.5 transition-colors touch-manipulation cursor-pointer shadow-sm"
              title="Vybrat a nahrát fotografie k zakázce"
            >
              {uploading ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin flex-shrink-0" />
                  <span>Nahrávám...</span>
                </>
              ) : (
                <>
                  <UploadCloud className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>Nahrát foto</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Upload Progress Indicator */}
        {uploadProgress && (
          <div className="p-2 text-xs bg-blue-500/10 border border-blue-500/30 text-blue-500 dark:text-blue-400 rounded-sm flex items-center gap-2 animate-in fade-in">
            <Loader2 className="w-3.5 h-3.5 animate-spin flex-shrink-0" />
            <span className="text-[11px] font-medium">{uploadProgress}</span>
          </div>
        )}

        {/* Success Toast */}
        {successMsg && (
          <div className="p-2 text-xs bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 rounded-sm flex items-center gap-2 animate-in fade-in">
            <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" />
            <span className="text-[11px] font-medium">{successMsg}</span>
          </div>
        )}

        {/* Error Alert */}
        {error && (
          <div className="p-2.5 text-xs bg-red-500/10 border border-red-500/30 text-red-500 dark:text-red-400 rounded-sm flex items-center justify-between gap-2">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError('')}
              className="text-red-400 hover:text-red-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Gallery Content */}
        {loading ? (
          <div className="py-8 text-center text-[10px] uppercase tracking-widest text-[var(--text-faint)]">
            Načítám fotografie...
          </div>
        ) : photos.length === 0 ? (
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="w-full py-8 px-4 text-center border-2 border-dashed border-[var(--border-strong)] hover:border-blue-500/80 rounded-sm bg-[var(--bg-main)]/40 hover:bg-blue-500/5 transition-all cursor-pointer group touch-manipulation"
          >
            {uploading ? (
              <span className="flex flex-col items-center gap-2">
                <Loader2 className="w-7 h-7 text-blue-500 animate-spin" />
                <span className="block text-[11px] uppercase tracking-wider text-[var(--text-main)] font-semibold">
                  {uploadProgress || 'Nahrávám fotografie...'}
                </span>
              </span>
            ) : (
              <span className="flex flex-col items-center">
                <span className="w-10 h-10 rounded-full bg-[var(--bg-card)] border border-[var(--border-color)] group-hover:border-blue-500 flex items-center justify-center mb-2 transition-colors">
                  <UploadCloud className="w-5 h-5 text-[var(--text-faint)] group-hover:text-blue-500 transition-colors" />
                </span>
                <span className="block text-[11px] uppercase tracking-wider text-[var(--text-main)] font-semibold group-hover:text-blue-500 transition-colors">
                  Klikněte pro nahrání nebo přetáhněte fotografie sem
                </span>
                <span className="block text-[9.5px] font-mono text-[var(--text-muted)] mt-1">
                  JPG, PNG, WEBP, HEIC z iPhonu • Max 40 MB na snímek
                </span>
              </span>
            )}
          </button>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1.5 snap-x no-scrollbar">
            {photos.map((photo, idx) => (
              <div
                key={photo.id}
                className="group relative flex-shrink-0 w-[115px] sm:w-[130px] aspect-[4/5] overflow-hidden rounded-sm border border-[var(--border-strong)] bg-black shadow-sm hover:border-blue-500 focus-within:border-blue-500 transition-all touch-manipulation snap-start"
              >
                <button type="button" onClick={() => setLightboxIndex(idx)} aria-label={`Zvětšit snímek ${idx + 1}`} className="block w-full h-full cursor-pointer">
                <img
                  src={photo.url_cesta}
                  alt={`Snímek ${idx + 1}`}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200 select-none"
                  loading="lazy"
                />
                </button>

                {/* Index badge */}
                <span className="absolute top-1 left-1 px-1.5 py-0.5 bg-black/75 text-[9px] font-mono text-white rounded-sm pointer-events-none shadow-sm">
                  {idx + 1}
                </span>

                {/* Type role badge */}
                {photo.typ && photo.typ !== 'detail' && (
                  <span className="absolute bottom-1 left-1 px-1.5 py-0.5 bg-black/75 text-[8.5px] font-mono uppercase text-amber-300 rounded-sm pointer-events-none shadow-sm">
                    {photo.typ === 'titulni' ? 'Titulní' : photo.typ === 'cifernik' ? 'Číselník' : photo.typ === 'strojek' ? 'Strojek' : photo.typ}
                  </span>
                )}

                {/* Hover / touch delete button */}
                <div className="absolute top-1 right-1 z-10 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                  <button
                    type="button"
                    onClick={(e) => handleDelete(photo.id, e)}
                    className="h-8 w-8 flex items-center justify-center bg-black/75 hover:bg-red-600 text-white rounded-sm transition-colors shadow-sm"
                    title="Smazat snímek"
                    aria-label={`Smazat snímek ${idx + 1}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}

            {/* Add Photo Tile button at the end of the carousel */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="group/add relative flex-shrink-0 w-[115px] sm:w-[130px] aspect-[4/5] overflow-hidden rounded-sm border-2 border-dashed border-[var(--border-strong)] hover:border-blue-500 bg-[var(--bg-main)]/40 hover:bg-blue-500/5 cursor-pointer flex flex-col items-center justify-center gap-2 transition-all touch-manipulation disabled:opacity-40 snap-start"
              title="Přidat další fotografie"
            >
              {uploading ? (
                <>
                  <Loader2 className="w-5 h-5 text-blue-500 animate-spin" />
                  <span className="text-[9px] font-mono uppercase tracking-wider text-blue-500 font-semibold px-2 text-center">
                    Nahrávám...
                  </span>
                </>
              ) : (
                <>
                  <div className="w-8 h-8 rounded-full bg-[var(--bg-card)] border border-[var(--border-color)] group-hover/add:border-blue-500 flex items-center justify-center transition-colors">
                    <Plus className="w-4 h-4 text-[var(--text-muted)] group-hover/add:text-blue-500 transition-colors" />
                  </div>
                  <span className="text-[9.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)] group-hover/add:text-blue-500 transition-colors">
                    Přidat foto
                  </span>
                </>
              )}
            </button>
          </div>
        )}
      </Card>
      </div>

      {/* Luxury Fullscreen Lightbox Modal (Mounted to body for true 100vw x 100vh with Macro Zoom & Pan) */}
      {mounted && lightboxIndex !== null && photos[lightboxIndex] && createPortal(
        <div
          ref={dialogRef} role="dialog" aria-modal="true" aria-label="Prohlížení fotek" tabIndex={-1} className="dark outline-none fixed inset-0 z-[999999] bg-black/95 backdrop-blur-xl flex items-center justify-center select-none animate-in fade-in duration-150 overflow-hidden"
          onClick={() => {
            if (zoom === 1) setLightboxIndex(null);
          }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          {/* LEFT SIDE HUD: Counter, Precision Zoom (+, %, -, Reset), Previous Arrow */}
          <div
            className="absolute top-1/2 -translate-y-1/2 flex flex-col items-center gap-2 sm:gap-2.5 z-50 pointer-events-auto"
            style={{
              left: 'max(0.75rem, env(safe-area-inset-left, 0.75rem))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Index Badge */}
            <span className="font-mono text-[9px] sm:text-[10px] text-white/95 font-semibold bg-black/75 px-2.5 py-1 rounded-sm border border-white/15 backdrop-blur-md shadow-2xl select-none">
              {lightboxIndex + 1}/{photos.length}
            </span>

            {/* Vertical Precision Zoom Dock */}
            <div className="flex flex-col items-center bg-black/65 backdrop-blur-md rounded-full p-1 border border-white/20 shadow-2xl">
              <button
                type="button"
                onClick={handleZoomIn}
                disabled={zoom >= 4}
                className="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-white hover:bg-white/20 active:bg-white/30 disabled:opacity-30 transition-colors touch-manipulation cursor-pointer"
                title="Přiblížit (+)"
                aria-label="Přiblížit"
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
                aria-label="Oddálit"
              >
                <ZoomOut className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </button>
              {zoom > 1 && (
                <button
                  type="button"
                  onClick={handleResetZoom}
                  className="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-blue-400 hover:bg-white/20 active:bg-white/30 transition-colors touch-manipulation border-t border-white/15 mt-0.5 cursor-pointer"
                  title="Reset 1:1"
                aria-label="Reset 1:1"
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
                aria-label="Předchozí foto"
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
                aria-label="Zavřít galerii"
            >
              <X className="w-5 h-5 sm:w-6 sm:h-6" strokeWidth={2.5} />
            </button>

            {/* Delete Photo Button */}
            <button
              type="button"
              onClick={(e) => handleDelete(photos[lightboxIndex].id, e)}
              className="w-8 h-8 sm:w-9 sm:h-9 bg-red-600/80 hover:bg-red-600 active:bg-red-700 text-white rounded-full flex items-center justify-center shadow-2xl border border-red-500/40 backdrop-blur-md transition-all hover:scale-105 active:scale-95 touch-manipulation cursor-pointer"
              aria-label="Smazat snímek" title="Smazat snímek"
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
                aria-label="Další foto"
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
