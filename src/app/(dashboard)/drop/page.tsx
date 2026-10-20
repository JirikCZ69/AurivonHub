'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Smartphone, UploadCloud, Film, Image as ImageIcon, Check, AlertCircle, ArrowRight, RefreshCw, X, ShieldCheck } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import Link from 'next/link';

interface OrderItem {
  id: number;
  znacka: string;
  model?: string | null;
  stav: string;
}

export default function IPhoneDropPage() {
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
          setOrders(data);
          if (data.length > 0) setSelectedOrderId(data[0].id);
        }
      })
      .catch(console.error);
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      setSelectedFiles(Array.from(e.target.files));
      setResultMsg(null);
    }
  };

  const removeFile = (index: number) => {
    setSelectedFiles(prev => prev.filter((_, i) => i !== index));
  };

  const handleUpload = async () => {
    if (selectedFiles.length === 0) {
      alert('Vyberte prosím nejprve fotky nebo video z telefonu.');
      return;
    }

    try {
      setUploading(true);
      setProgressText(`Nahrávám ${selectedFiles.length} soubor(ů)...`);

      const formData = new FormData();
      if (selectedOrderId) {
        formData.append('orderId', selectedOrderId.toString());
      }
      formData.append('category', category);

      for (const file of selectedFiles) {
        formData.append('files', file);
      }

      const res = await fetch('/api/drop/upload', {
        method: 'POST',
        body: formData
      });

      const data = await res.json();

      if (res.ok && data.success) {
        setResultMsg({
          type: 'success',
          text: `Přeneseno ${data.count} soubor(ů) do dílny na PC!`,
          link: category === 'video' ? '/media' : `/orders/${selectedOrderId}`
        });
        setSelectedFiles([]);
        if (fileInputRef.current) fileInputRef.current.value = '';
      } else {
        setResultMsg({ type: 'error', text: data.error || 'Nahrávání selhalo.' });
      }
    } catch (e: any) {
      setResultMsg({ type: 'error', text: 'Chyba při přenosu: ' + (e.message || 'Zkontrolujte připojení.') });
    } finally {
      setUploading(false);
      setProgressText('');
    }
  };

  return (
    <div className="p-3 sm:p-6 md:p-8 landscape:p-3.5 max-w-5xl mx-auto space-y-3 sm:space-y-5">
      
      {/* Header - Compact single-line in landscape */}
      <div className="border-b border-[var(--border-color)] pb-3 sm:pb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Smartphone className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400 flex-shrink-0" />
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.15em] sm:tracking-[0.2em] uppercase text-[var(--text-main)] whitespace-nowrap flex-shrink-0">
            iPhone Drop
          </h1>
          <span className="hidden lg:inline-block text-[10px] text-[var(--text-faint)] uppercase tracking-wider font-mono truncate">
            (Přenos z dílny do PC)
          </span>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm bg-blue-500/10 border border-blue-500/30 text-[9px] font-mono text-blue-400">
            <ShieldCheck className="w-3 h-3" />
            <span className="hidden xs:inline">Tailscale</span> P2P
          </span>
          <span className="text-[10px] font-mono text-[var(--text-faint)]">
            {orders.length} zakázek
          </span>
        </div>
      </div>

      {/* Result Alert */}
      {resultMsg && (
        <div className={`p-2.5 sm:p-3.5 border text-xs flex flex-row items-center justify-between gap-3 ${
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
              <span>{category === 'video' ? 'AI střih' : 'Zakázka'}</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
          )}
        </div>
      )}

      {/* Single-Column on Mobile & Phone Landscape, Two-Column only on Desktop PC (lg:grid-cols-12) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-5">
        
        {/* STEP 1 & 2: Controls (Order & Category) */}
        <div className="lg:col-span-5 flex flex-col gap-3 min-w-0">
          
          <Card className="p-3.5 sm:p-4 space-y-3 border-[var(--border-strong)] bg-[var(--bg-card)]">
            
            {/* Step 1: Select Watch Order - Full width, zero truncation */}
            <div className="space-y-1.5">
              <label className="block text-[9px] uppercase tracking-widest font-bold text-[var(--text-faint)]">
                1. Vyberte zakázku hodinek:
              </label>
              <select
                value={selectedOrderId}
                onChange={(e) => setSelectedOrderId(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 font-sans"
              >
                {orders.map(o => (
                  <option key={o.id} value={o.id}>
                    #{o.id} • {o.znacka} {o.model || ''} ({o.stav})
                  </option>
                ))}
              </select>
            </div>

            {/* Step 2: Category Toggle - Spacious 2 columns with full subtitles */}
            <div className="space-y-1.5">
              <label className="block text-[9px] uppercase tracking-widest font-bold text-[var(--text-faint)]">
                2. Co z iPhonu posíláte?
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
                    <span className="block text-xs uppercase font-bold truncate">Fotky</span>
                    <span className="block text-[9px] text-[var(--text-faint)] truncate">Galerie zakázky</span>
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
                    <span className="block text-[9px] text-[var(--text-faint)] truncate">AI Reel dílny</span>
                  </div>
                </button>
              </div>
            </div>

          </Card>

          {/* Micro Info Badge (Desktop PC only) */}
          <div className="px-3 py-2 bg-[var(--bg-card)] border border-[var(--border-color)] text-[9px] text-[var(--text-muted)] leading-relaxed rounded-sm hidden lg:block">
            <span className="text-[var(--text-faint)]">Cíl na PC:</span>{' '}
            <code className="text-blue-400">
              {category === 'video' ? 'Workspace/footage/raw' : 'public/uploads/orders'}
            </code>
          </div>

        </div>

        {/* STEP 3 & ACTION: File Picker, Selected Files & Primary Action Button */}
        <div className="lg:col-span-7 flex flex-col gap-3 min-w-0">
          
          <Card className="p-3.5 sm:p-4 space-y-3 border-[var(--border-strong)] bg-[var(--bg-card)] flex-1 flex flex-col justify-between">
            
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-[9px] uppercase tracking-widest font-bold text-[var(--text-faint)]">
                  3. Výběr médií z iPhonu:
                </label>
                {selectedFiles.length > 0 && (
                  <span className="text-[9px] font-mono text-blue-400">
                    Vybráno: {selectedFiles.length} soubor(ů)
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

              {/* Tap Zone - Spacious tap target */}
              <label
                htmlFor="iphone-file-input"
                className="w-full p-4 sm:p-6 border-2 border-dashed border-[var(--border-strong)] hover:border-blue-500/60 bg-[var(--bg-main)] rounded cursor-pointer flex flex-col items-center justify-center text-center space-y-1.5 group transition-all"
              >
                <div className="w-9 h-9 sm:w-11 sm:h-11 rounded-full bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 group-hover:scale-105 transition-transform">
                  <UploadCloud className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <span className="text-xs sm:text-sm uppercase tracking-wider font-bold text-[var(--text-main)] block">
                  Klepněte pro výběr {category === 'video' ? 'videa' : 'fotek'}
                </span>
                <span className="text-[9px] sm:text-[10px] text-[var(--text-faint)] max-w-sm block">
                  Otevře galerii iOS. Lze označit více položek naráz.
                </span>
              </label>
            </div>

            {/* Selected Files List */}
            {selectedFiles.length > 0 ? (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[8px] sm:text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold">
                  <span>Položky ve frontě:</span>
                  <button 
                    type="button" 
                    onClick={() => setSelectedFiles([])}
                    className="text-red-400 hover:underline cursor-pointer"
                  >
                    Vymazat vše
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
              <div className="py-2 text-center text-[9px] sm:text-[10px] text-[var(--text-faint)] font-mono">
                — Žádný soubor zatím nebyl vybrán —
              </div>
            )}

            {/* Primary Action Button - Large, prominent, easily reachable right below files */}
            <button
              type="button"
              onClick={handleUpload}
              disabled={uploading || selectedFiles.length === 0}
              className="w-full h-10 sm:h-11 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-medium text-[11px] sm:text-xs uppercase tracking-[0.15em] sm:tracking-[0.2em] flex items-center justify-center gap-2 transition-all shadow-sm rounded-sm mt-2 cursor-pointer"
            >
              {uploading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>{progressText || 'Nahrávám...'}</span>
                </>
              ) : (
                <>
                  <UploadCloud className="w-4 h-4 sm:w-5 sm:h-5" />
                  <span>Odeslat do PC {selectedFiles.length > 0 && `(${selectedFiles.length})`}</span>
                </>
              )}
            </button>

          </Card>

        </div>

      </div>

      {/* Info Card at bottom */}
      <div className="p-3 bg-[var(--bg-card)] border border-[var(--border-color)] text-[10px] text-[var(--text-muted)] leading-relaxed rounded-sm">
        <span className="font-bold text-[var(--text-main)] block uppercase text-[9px] tracking-wider mb-0.5">
          💡 Přímý přenos přes Tailscale:
        </span>
        <p>
          Data se přenášejí přímo z vašeho iPhonu na disk tohoto PC. Fotky se přiřadí k zakázce, video je okamžitě připraveno pro AI střih.
        </p>
      </div>

    </div>
  );
}
