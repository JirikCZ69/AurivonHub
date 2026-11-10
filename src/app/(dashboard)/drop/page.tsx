'use client';

import React, { useState, useEffect, useRef, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Smartphone, UploadCloud, Film, Image as ImageIcon, Check, AlertCircle, ArrowRight, RefreshCw, X, ShieldCheck } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import Link from 'next/link';

interface OrderItem {
  id: number;
  znacka: string;
  model?: string | null;
  stav: string;
}

function DropContent() {
  const searchParams = useSearchParams();
  const queryOrderId = searchParams.get('orderId');

  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<number | ''>('');
  const [category, setCategory] = useState<'photos' | 'video'>('photos');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progressText, setProgressText] = useState('');
  const [resultMsg, setResultMsg] = useState<{ type: 'success' | 'error'; text: string; link?: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch('/api/orders')
      .then(res => res.json())
      .then((data: OrderItem[]) => {
        if (Array.isArray(data)) {
          // Prodané zakázky už fotky/videa z ponku nepotřebují.
          data = data.filter(o => o.stav !== 'Prodano' && o.stav !== 'Prodáno');
          setOrders(data);
          if (queryOrderId) {
            const parsed = parseInt(queryOrderId, 10);
            if (!isNaN(parsed) && data.some(o => o.id === parsed)) {
              setSelectedOrderId(parsed);
              return;
            }
          }
          if (data.length > 0) setSelectedOrderId(data[0].id);
        }
      })
      .catch(console.error);
  }, [queryOrderId]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      setSelectedFiles(Array.from(e.target.files));
      setResultMsg(null);
    }
  };

  const removeFile = (index: number) => {
    setSelectedFiles(prev => prev.filter((_, i) => i !== index));
  };

  /** Jeden soubor = jeden PUT se surovým tělem (streamuje se na disk), s průběhem v %. */
  const uploadOne = (file: File, onProgress: (pct: number) => void) =>
    new Promise<void>((resolve, reject) => {
      const qs = new URLSearchParams({ orderId: String(selectedOrderId), category, name: file.name });
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', `/api/drop/upload?${qs}`);
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) return resolve();
        let msg = `HTTP ${xhr.status}`;
        try { msg = JSON.parse(xhr.responseText).error || msg; } catch { /* ne-JSON odpověď */ }
        reject(new Error(msg));
      };
      xhr.onerror = () => reject(new Error('Spojení se serverem bylo přerušeno'));
      xhr.send(file);
    });

  const handleUpload = async () => {
    if (selectedFiles.length === 0) return;
    if (!selectedOrderId) {
      setResultMsg({ type: 'error', text: 'Nejdřív vyberte zakázku.' });
      return;
    }

    setUploading(true);
    setResultMsg(null);
    let done = 0;
    const failed: string[] = [];
    for (const [i, file] of selectedFiles.entries()) {
      try {
        await uploadOne(file, pct => setProgressText(`Soubor ${i + 1}/${selectedFiles.length} · ${pct} %`));
        done++;
      } catch (err) {
        failed.push(`${file.name}: ${err instanceof Error ? err.message : 'chyba'}`);
      }
    }
    setUploading(false);
    setProgressText('');

    if (failed.length === 0) {
      setResultMsg({
        type: 'success',
        text: `Nahráno ${done} ${done === 1 ? 'soubor' : done < 5 ? 'soubory' : 'souborů'}`,
        link: category === 'video' ? '/media' : `/orders/${selectedOrderId}`,
      });
      setSelectedFiles([]);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } else {
      setResultMsg({ type: 'error', text: `Nahráno ${done}/${selectedFiles.length}. Selhalo: ${failed.join('; ')}` });
      setSelectedFiles(prev => prev.filter(f => failed.some(m => m.startsWith(`${f.name}:`))));
    }
  };

  return (
    <div className="p-4 sm:p-6 md:p-8 short:p-3.5 max-w-5xl mx-auto space-y-4 sm:space-y-6 short:space-y-3">
      
      {/* Header */}
      <div className="border-b border-[var(--border-color)] pb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Smartphone className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400 flex-shrink-0" />
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.15em] sm:tracking-[0.2em] uppercase text-[var(--text-main)] whitespace-nowrap flex-shrink-0">
            iPhone Drop
          </h1>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-blue-500/10 border border-blue-500/30 text-[9px] font-mono text-blue-400">
            <ShieldCheck className="w-3 h-3" /> Tailscale P2P
          </span>
          <span className="text-[10px] font-mono text-[var(--text-faint)]">
            {orders.length} zakázek
          </span>
        </div>
      </div>

      {/* Result Alert */}
      {resultMsg && (
        <div className={`p-2.5 sm:p-3 border text-xs flex flex-row items-center justify-between gap-3 ${
          resultMsg.type === 'success' 
            ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400' 
            : 'bg-red-500/10 border-red-500/40 text-red-400'
        }`}>
          <div className="flex items-center gap-2 min-w-0">
            {resultMsg.type === 'success' ? <Check className="w-4 h-4 flex-shrink-0" /> : <AlertCircle className="w-4 h-4 flex-shrink-0" />}
            <span className="truncate">{resultMsg.text}</span>
          </div>

          {resultMsg.link && (
            <Link 
              href={resultMsg.link}
              className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-[9px] uppercase font-bold tracking-wider rounded transition-colors text-emerald-300 flex-shrink-0"
            >
              <span>{category === 'video' ? 'IG Návrhy' : 'Detail'}</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
          )}
        </div>
      )}

      {/* Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4">
        
        {/* Controls */}
        <div className="lg:col-span-5 flex flex-col gap-3 min-w-0">
          
          <Card className="p-3.5 sm:p-4 space-y-3 border-[var(--border-strong)] bg-[var(--bg-card)]">
            
            {/* Order Selection */}
            <div className="space-y-1.5">
              <label className="block text-[9px] uppercase tracking-widest font-bold text-[var(--text-faint)]">
                Zakázka
              </label>
              <select
                value={selectedOrderId}
                onChange={(e) => setSelectedOrderId(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 font-sans"
              >
                {orders.map(o => (
                  <option key={o.id} value={o.id}>
                    #{o.id} • {o.znacka} {o.model || ''} • {o.stav}
                  </option>
                ))}
              </select>
            </div>

            {/* Category Toggle */}
            <div className="space-y-1.5">
              <label className="block text-[9px] uppercase tracking-widest font-bold text-[var(--text-faint)]">
                Typ média
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => { setCategory('photos'); setSelectedFiles([]); }}
                  className={`p-2.5 sm:p-3 border text-left flex items-center gap-2.5 transition-colors rounded-sm min-w-0 ${
                    category === 'photos'
                      ? 'bg-blue-600/10 border-blue-500 text-blue-400 font-semibold'
                      : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
                  }`}
                >
                  <ImageIcon className="w-4 h-4 flex-shrink-0" />
                  <div className="min-w-0 flex-1">
                    <span className="block text-xs uppercase font-bold truncate">Fotografie</span>
                    <span className="block text-[9px] text-[var(--text-faint)] truncate">Galerie</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => { setCategory('video'); setSelectedFiles([]); }}
                  className={`p-2.5 sm:p-3 border text-left flex items-center gap-2.5 transition-colors rounded-sm min-w-0 ${
                    category === 'video'
                      ? 'bg-pink-600/10 border-pink-500 text-pink-400 font-semibold'
                      : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
                  }`}
                >
                  <Film className="w-4 h-4 flex-shrink-0" />
                  <div className="min-w-0 flex-1">
                    <span className="block text-xs uppercase font-bold truncate">Video</span>
                    <span className="block text-[9px] text-[var(--text-faint)] truncate">Střižna</span>
                  </div>
                </button>
              </div>
            </div>

          </Card>

        </div>

        {/* Upload Zone */}
        <div className="lg:col-span-7 flex flex-col gap-3 min-w-0">
          
          <Card className="p-3.5 sm:p-4 space-y-3 border-[var(--border-strong)] bg-[var(--bg-card)] flex-1 flex flex-col justify-between">
            
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-[9px] uppercase tracking-widest font-bold text-[var(--text-faint)]">
                  Média
                </label>
                {selectedFiles.length > 0 && (
                  <span className="text-[9px] font-mono text-blue-400">
                    Vybráno: {selectedFiles.length}
                  </span>
                )}
              </div>

              {/* Hidden input */}
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={category === 'video' ? 'video/mp4,video/quicktime,video/*' : 'image/*'}
                onChange={handleFileChange}
                className="hidden"
                id="iphone-file-input"
              />

              {/* Tap Zone */}
              <label
                htmlFor="iphone-file-input"
                className="w-full p-4 sm:p-6 border-2 border-dashed border-[var(--border-strong)] hover:border-blue-500/60 bg-[var(--bg-main)] rounded cursor-pointer flex flex-col items-center justify-center text-center space-y-1.5 group transition-all"
              >
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 group-hover:scale-105 transition-transform">
                  <UploadCloud className="w-5 h-5" />
                </div>
                <span className="text-xs uppercase tracking-wider font-bold text-[var(--text-main)] block">
                  Vybrat {category === 'video' ? 'video' : 'fotografie'}
                </span>
              </label>
            </div>

            {/* Selected Files List */}
            {selectedFiles.length > 0 ? (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[8px] sm:text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold">
                  <span>Fronta:</span>
                  <button 
                    type="button" 
                    onClick={() => setSelectedFiles([])}
                    className="text-red-400 hover:underline cursor-pointer"
                  >
                    Vymazat
                  </button>
                </div>
                <div className="max-h-36 overflow-y-auto no-scrollbar space-y-1 border border-[var(--border-color)] p-1.5 bg-[var(--bg-main)]">
                  {selectedFiles.map((file, idx) => (
                    <div 
                      key={idx} 
                      className="flex items-center justify-between p-2 bg-[var(--bg-card)] border border-[var(--border-color)] text-xs"
                    >
                      <span className="truncate pr-2 text-[var(--text-main)] font-mono text-[10px] sm:text-xs">
                        {file.name}
                      </span>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <span className="text-[9px] font-mono text-[var(--text-faint)]">
                          {(file.size / (1024 * 1024)).toFixed(2)} MB
                        </span>
                        <button
                          type="button"
                          onClick={() => removeFile(idx)}
                          className="text-[var(--text-faint)] hover:text-red-400 p-0.5"
                          title="Odebrat"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="py-2 text-center text-[9px] text-[var(--text-faint)] font-mono">
                — Žádné vybrané soubory —
              </div>
            )}

            {/* Primary Action Button */}
            <button
              type="button"
              onClick={handleUpload}
              disabled={uploading || selectedFiles.length === 0}
              className="w-full h-10 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-medium text-[11px] uppercase tracking-[0.15em] flex items-center justify-center gap-2 transition-all shadow-sm rounded-sm mt-2 cursor-pointer"
            >
              {uploading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>{progressText || 'Nahrávám...'}</span>
                </>
              ) : (
                <>
                  <UploadCloud className="w-4 h-4" />
                  <span>Nahrát {selectedFiles.length > 0 ? `• ${selectedFiles.length}` : ''}</span>
                </>
              )}
            </button>

          </Card>

        </div>

      </div>

    </div>
  );
}

export default function IPhoneDropPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs uppercase tracking-widest text-zinc-500 font-mono">Načítání...</div>}>
      <DropContent />
    </Suspense>
  );
}
