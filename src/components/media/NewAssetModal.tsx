'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Film, Image as ImageIcon, Loader2, Sparkles, X } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { PhotoPicker, isJpeg, type PickerPhoto } from './PhotoPicker';

interface OrderRow {
  id: number;
  znacka: string;
  model?: string | null;
  stav: string;
  typ_zakazky?: string | null;
}

interface OrderPhoto extends PickerPhoto {
  orderIndex?: number | null;
}

/**
 * Nový návrh: hodinář vybere zakázku, typ (Post / Reel) a u postu fotky v pořadí.
 * Popisek napíše AI jen z faktů zakázky; nic se nepublikuje — návrh jde ke schválení.
 */
export function NewAssetModal({
  initialType, onClose, onCreated,
}: {
  initialType: 'REEL' | 'CAROUSEL';
  onClose: () => void;
  onCreated: (asset: unknown, note: string | null) => void;
}) {
  const [type, setType] = useState<'REEL' | 'CAROUSEL'>(initialType);
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [orderQuery, setOrderQuery] = useState('');
  const [orderId, setOrderId] = useState<number | null>(null);
  const [photos, setPhotos] = useState<OrderPhoto[] | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/orders')
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then((d: OrderRow[]) => setOrders(d))
      .catch(() => setError('Zakázky se nepodařilo načíst.'));
  }, []);

  useEffect(() => {
    if (!orderId) return;
    let alive = true;
    fetch(`/api/orders/${orderId}`)
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(d => {
        if (!alive) return;
        const list: OrderPhoto[] = [...(d.fotky || d.order?.fotky || [])]
          .sort((a: OrderPhoto, b: OrderPhoto) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0));
        setPhotos(list);
      })
      .catch(() => alive && setError('Fotky zakázky se nepodařilo načíst.'));
    return () => { alive = false; };
  }, [orderId]);

  const filteredOrders = useMemo(() => {
    const q = orderQuery.trim().toLowerCase();
    return (orders || []).filter(o => !q || `${o.id} ${o.znacka} ${o.model || ''} ${o.stav}`.toLowerCase().includes(q));
  }, [orders, orderQuery]);

  const order = orders?.find(o => o.id === orderId) || null;
  const jpegCount = photos?.filter(isJpeg).length ?? 0;
  const carouselInvalid = type === 'CAROUSEL' && (selected.length < 2 || selected.length > 10);
  const canCreate = !!orderId && !busy && !carouselInvalid;

  const create = async () => {
    if (!canCreate) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/social/assets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, orderId, ...(type === 'CAROUSEL' ? { photoIds: selected } : {}), prompt }),
      });
      const d = await res.json();
      if (!res.ok || !d.asset) throw new Error(d.error || 'Návrh se nepodařilo vytvořit.');
      onCreated(d.asset, d.asset.chyba_zprava ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Návrh se nepodařilo vytvořit.');
    } finally {
      setBusy(false);
    }
  };

  const labelCls = 'block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1';

  return createPortal(
    <div
      className="fixed inset-0 bg-black/80 backdrop-blur-md z-[99999] flex items-center justify-center p-3"
      onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <Card className="w-full max-w-[720px] max-h-[92dvh] p-3 sm:p-4 bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-2xl flex flex-col gap-3 rounded-none overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2 flex-shrink-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 text-blue-400" aria-hidden />
            <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--text-main)]">Nový návrh</h3>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Zavřít"
            className="h-6 w-6 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)]">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="overflow-y-auto space-y-3 pr-0.5">
          {/* Typ */}
          <div className="grid grid-cols-2 gap-2">
            {([['CAROUSEL', 'Post / karusel', ImageIcon], ['REEL', 'Reel 9:16', Film]] as const).map(([t, label, Icon]) => (
              <button key={t} type="button" onClick={() => setType(t)} aria-pressed={type === t}
                className={`h-9 flex items-center justify-center gap-2 border text-[10.5px] uppercase tracking-widest transition-colors ${
                  type === t ? 'border-blue-400 bg-blue-500/10 text-[var(--text-main)]' : 'border-[var(--border-color)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                }`}>
                <Icon className="w-3.5 h-3.5" aria-hidden /> {label}
              </button>
            ))}
          </div>

          {/* Zakázka */}
          <div>
            <label htmlFor="newAssetOrderQuery" className={labelCls}>Zakázka</label>
            <input id="newAssetOrderQuery" value={orderQuery} onChange={e => setOrderQuery(e.target.value)} placeholder="Hledat značku, model nebo číslo…"
              className="w-full h-8 px-2.5 mb-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 placeholder:text-[var(--text-faint)]" />
            <div className="max-h-40 overflow-y-auto border border-[var(--border-color)] divide-y divide-[var(--border-color)]">
              {!orders && !error && <p className="p-2.5 text-[11px] text-[var(--text-faint)]">Načítám zakázky…</p>}
              {orders && filteredOrders.length === 0 && <p className="p-2.5 text-[11px] text-[var(--text-faint)]">Nic nenalezeno.</p>}
              {filteredOrders.map(o => (
                <button key={o.id} type="button" aria-pressed={orderId === o.id}
                  onClick={() => { if (o.id !== orderId) { setPhotos(null); setSelected([]); setOrderId(o.id); } }}
                  className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left text-[11px] transition-colors ${
                    orderId === o.id ? 'bg-blue-500/10 text-[var(--text-main)]' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                  }`}>
                  <span className="truncate"><span className="font-mono text-[var(--text-faint)]">#{o.id}</span> {o.znacka} {o.model || ''}</span>
                  <span className="text-[9px] uppercase tracking-wider text-[var(--text-faint)] flex-shrink-0">{o.typ_zakazky ? `${o.typ_zakazky} · ` : ''}{o.stav}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Fotky (karusel) */}
          {type === 'CAROUSEL' && orderId && (
            <div>
              <div className="flex items-baseline justify-between gap-2 mb-1">
                <span className={labelCls}>Fotky do postu — ťukni v pořadí, jak mají jít</span>
                <span className={`text-[10px] font-mono ${carouselInvalid ? 'text-amber-500' : 'text-[var(--text-faint)]'}`}>{selected.length} / 2–10</span>
              </div>
              {!photos && <p className="text-[11px] text-[var(--text-faint)]">Načítám fotky…</p>}
              {photos && jpegCount < 2 && (
                <p className="text-[11px] p-2.5 border border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300">
                  Zakázka {order ? `${order.znacka} ${order.model || ''}` : ''} má {jpegCount} použitelných fotek JPEG — karusel potřebuje aspoň 2. Nahrajte je přes iPhone Drop.
                </p>
              )}
              {photos && photos.length > 0 && <PhotoPicker photos={photos} selected={selected} onChange={setSelected} />}
            </div>
          )}

          {type === 'REEL' && orderId && (
            <p className="text-[11px] text-[var(--text-faint)] p-2.5 border border-[var(--border-color)]">
              Vznikne návrh Reelu s popiskem. Video se doplní střihem ze záznamu zakázky.
            </p>
          )}

          {/* Pokyn pro AI */}
          {orderId && (
            <div>
              <label htmlFor="newAssetPrompt" className={labelCls}>Pokyn pro AI k textu (nepovinné)</label>
              <input id="newAssetPrompt" value={prompt} onChange={e => setPrompt(e.target.value)} maxLength={500}
                placeholder="Např. zdůrazni nové sklíčko, kratší text…"
                className="w-full h-8 px-2.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 placeholder:text-[var(--text-faint)]" />
            </div>
          )}

          {error && <p role="alert" className="text-[11px] text-red-400">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-color)] pt-2.5 flex-shrink-0">
          <button type="button" onClick={onClose} disabled={busy}
            className="h-8 px-3 border border-[var(--border-color)] text-[10px] uppercase tracking-widest text-[var(--text-muted)] hover:bg-[var(--bg-hover)]">
            Zrušit
          </button>
          <button type="button" onClick={create} disabled={!canCreate}
            className="h-8 px-3.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[10px] font-semibold uppercase tracking-widest flex items-center gap-1.5">
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {busy ? 'AI píše text…' : 'Vytvořit návrh'}
          </button>
        </div>
      </Card>
    </div>,
    document.body,
  );
}
