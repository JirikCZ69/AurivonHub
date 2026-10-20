'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  Film, Image as ImageIcon, Calendar, Sparkles, RefreshCw, Check, 
  Clock, Play, Pause, ChevronRight, X, AlertCircle, Copy, Send, 
  Sliders, ShieldCheck, Volume2
} from 'lucide-react';
import { Card } from '@/components/ui/Card';

const InstagramIcon = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
    <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
    <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
  </svg>
);

interface HookCandidate {
  index: number;
  time_start: number;
  duration: number;
  score: number;
  label: string;
}

interface MarketingAsset {
  id: number;
  zakazka_id: number;
  faze: string;
  typ: string;
  stav: string;
  video_cesta?: string | null;
  thumbnail_cesta?: string | null;
  hook_index: number;
  kandidati_json?: string | null;
  titulek?: string | null;
  hashtagy?: string | null;
  ig_post_id?: string | null;
  permalink?: string | null;
  schvaleno_kdy?: string | null;
  publikovano_kdy?: string | null;
  zakazka?: {
    id: number;
    znacka: string;
    model?: string | null;
    stav: string;
    kalibr?: string | null;
    fotky?: Array<{ id: number; url_cesta: string }>;
  } | null;
}

export default function MediaPage() {
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState<'reels' | 'posts' | 'scheduled'>('reels');
  const [assets, setAssets] = useState<MarketingAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Scheduling Modal State
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [targetAsset, setTargetAsset] = useState<MarketingAsset | null>(null);
  const [scheduledDateTime, setScheduledDateTime] = useState('');
  const [scheduling, setScheduling] = useState(false);

  // Custom AI command per asset
  const [customPrompts, setCustomPrompts] = useState<Record<number, string>>({});
  const [captionEdits, setCaptionEdits] = useState<Record<number, string>>({});
  const [renderingAssetId, setRenderingAssetId] = useState<number | null>(null);
  const [showSafeZone, setShowSafeZone] = useState<Record<number, boolean>>({});
  const [copiedCaptionId, setCopiedCaptionId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const handleCopyCaption = (assetId: number, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedCaptionId(assetId);
    setTimeout(() => setCopiedCaptionId(null), 2000);
  };

  const handleRenderVideo = async (assetId: number, hookIndex: number = 0) => {
    try {
      setRenderingAssetId(assetId);
      setFeedbackMsg({ type: 'info', text: 'Střihač videí (FFmpeg + ASMR mastering) stříhá a renderuje Reel 9:16...' });
      
      const res = await fetch('/api/media/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assetId, hookIndex })
      });

      const data = await res.json();
      if (res.ok && data.asset) {
        setFeedbackMsg({ 
          type: 'success', 
          text: `Reel byl úspěšně vyrenderován za ${data.cutter?.render_time_sec || 8}s s ASMR zvukem a 9:16 ořezem!` 
        });
        fetchAssets();
      } else {
        setFeedbackMsg({ type: 'error', text: data.error || 'Renderování videa selhalo.' });
      }
    } catch {
      setFeedbackMsg({ type: 'error', text: 'Chyba při komunikaci se střihačem videí.' });
    } finally {
      setRenderingAssetId(null);
      setTimeout(() => setFeedbackMsg(null), 5000);
    }
  };

  const fetchAssets = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/social/assets');
      if (res.ok) {
        const data = await res.json();
        setAssets(data.assets || []);
      }
    } catch (e) {
      console.error(e);
      setFeedbackMsg({ type: 'error', text: 'Nepodařilo se načíst marketingové návrhy.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setMounted(true);
    fetchAssets();
  }, []);

  const handleGenerateNew = async (type: 'REEL' | 'CAROUSEL') => {
    try {
      setGenerating(true);
      const res = await fetch('/api/social/assets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type })
      });
      const data = await res.json();
      if (res.ok && data.asset) {
        setAssets(prev => [data.asset, ...prev]);
        setFeedbackMsg({ type: 'success', text: `Byl vytvořen nový návrh pro ${type === 'REEL' ? 'Reels' : 'Post'}!` });
      } else {
        setFeedbackMsg({ type: 'error', text: data.error || 'Generování selhalo.' });
      }
    } catch {
      setFeedbackMsg({ type: 'error', text: 'Chyba při komunikaci s API.' });
    } finally {
      setGenerating(false);
      setTimeout(() => setFeedbackMsg(null), 4000);
    }
  };

  const handleRefineWithAI = async (asset: MarketingAsset) => {
    const userPrompt = customPrompts[asset.id]?.trim();
    if (!userPrompt) {
      alert('Nejprve napište instrukci nebo příkaz pro AI do textového pole.');
      return;
    }

    try {
      setFeedbackMsg({ type: 'info', text: 'Lokální AI (Ollama) přeformulovává popisek podle vašich instrukcí...' });
      const currentCaption = captionEdits[asset.id] !== undefined ? captionEdits[asset.id] : (asset.titulek || '');

      const res = await fetch('/api/social/refine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assetId: asset.id,
          currentCaption,
          instruction: userPrompt,
          brand: asset.zakazka?.znacka,
          model: asset.zakazka?.model
        })
      });

      const data = await res.json();
      if (res.ok && data.refinedCaption) {
        setCaptionEdits(prev => ({ ...prev, [asset.id]: data.refinedCaption }));
        setCustomPrompts(prev => ({ ...prev, [asset.id]: '' }));
        setFeedbackMsg({ type: 'success', text: 'Popisek byl úspěšně přeformulován lokální AI!' });
        fetchAssets();
      } else {
        setFeedbackMsg({ type: 'error', text: data.error || 'Úprava selhala.' });
      }
    } catch {
      setFeedbackMsg({ type: 'error', text: 'Chyba při komunikaci s lokálním AI serverem.' });
    } finally {
      setTimeout(() => setFeedbackMsg(null), 4000);
    }
  };

  const openScheduleModal = (asset: MarketingAsset) => {
    setTargetAsset(asset);
    // Default to tomorrow 18:00
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(18, 0, 0, 0);
    const tzOffset = tomorrow.getTimezoneOffset() * 60000;
    const localISOTime = new Date(tomorrow.getTime() - tzOffset).toISOString().slice(0, 16);
    setScheduledDateTime(localISOTime);
    setScheduleModalOpen(true);
  };

  const setPresetTime = (hoursFromNow: number, targetHour: number, targetMinute: number = 0) => {
    const target = new Date();
    if (hoursFromNow > 0) {
      target.setDate(target.getDate() + Math.floor(hoursFromNow / 24));
    }
    target.setHours(targetHour, targetMinute, 0, 0);
    const tzOffset = target.getTimezoneOffset() * 60000;
    const localISOTime = new Date(target.getTime() - tzOffset).toISOString().slice(0, 16);
    setScheduledDateTime(localISOTime);
  };

  const confirmSchedule = async () => {
    if (!targetAsset || !scheduledDateTime) return;
    try {
      setScheduling(true);
      const activeCaption = captionEdits[targetAsset.id] !== undefined ? captionEdits[targetAsset.id] : (targetAsset.titulek || '');

      const res = await fetch('/api/social/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assetId: targetAsset.id,
          caption: activeCaption,
          scheduledFor: new Date(scheduledDateTime).toISOString()
        })
      });

      const data = await res.json();
      if (res.ok) {
        setFeedbackMsg({ 
          type: 'success', 
          text: `Úspěšně naplánováno na ${new Date(scheduledDateTime).toLocaleString('cs-CZ')}! Publikace proběhne automaticky.` 
        });
        setScheduleModalOpen(false);
        fetchAssets();
      } else {
        setFeedbackMsg({ type: 'error', text: data.error || 'Nepodařilo se naplánovat.' });
      }
    } catch {
      setFeedbackMsg({ type: 'error', text: 'Chyba při plánování publikace.' });
    } finally {
      setScheduling(false);
      setTimeout(() => setFeedbackMsg(null), 5000);
    }
  };

  const [rejectingId, setRejectingId] = useState<number | null>(null);

  const handleReject = async (assetId: number) => {
    if (!confirm('Opravdu chcete tento návrh odmítnout a smazat?')) return;
    try {
      setRejectingId(assetId);
      const res = await fetch(`/api/social/assets?id=${assetId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setAssets(prev => prev.filter(a => a.id !== assetId));
        setFeedbackMsg({ type: 'info', text: 'Návrh byl odmítnut a odstraněn.' });
      } else {
        const data = await res.json();
        setFeedbackMsg({ type: 'error', text: data.error || 'Odmítnutí selhalo.' });
      }
    } catch {
      setFeedbackMsg({ type: 'error', text: 'Chyba při mazání návrhu.' });
    } finally {
      setRejectingId(null);
      setTimeout(() => setFeedbackMsg(null), 4000);
    }
  };

  const filteredAssetsList = assets.filter(a => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase().trim();
    const brand = a.zakazka?.znacka?.toLowerCase() || '';
    const model = a.zakazka?.model?.toLowerCase() || '';
    const idStr = a.zakazka_id?.toString() || '';
    const assetIdStr = a.id?.toString() || '';
    return brand.includes(q) || model.includes(q) || idStr.includes(q) || assetIdStr.includes(q);
  });

  const reelsAssets = filteredAssetsList.filter(a => a.typ === 'REEL' && a.stav !== 'SCHEDULED' && a.stav !== 'PUBLISHED');
  const postAssets = filteredAssetsList.filter(a => a.typ === 'CAROUSEL' && a.stav !== 'SCHEDULED' && a.stav !== 'PUBLISHED');
  const scheduledAssets = filteredAssetsList.filter(a => a.stav === 'SCHEDULED');

  return (
    <div className="p-3 sm:p-6 md:p-8 landscape:p-3.5 max-w-7xl mx-auto space-y-4 sm:space-y-6 md:space-y-8">
      
      {/* Top Header - Unified luxury atelier styling */}
      <div className="flex flex-col gap-2.5 border-b border-[var(--border-color)] pb-3 sm:pb-4">
        <div className="flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <Film className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400 flex-shrink-0" />
            <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.15em] sm:tracking-[0.2em] uppercase text-[var(--text-main)] whitespace-nowrap flex-shrink-0">
              IG Návrhy
            </h1>
            <span className="hidden lg:inline-block text-[10px] text-[var(--text-faint)] uppercase tracking-wider font-mono truncate">
              (AI Autopilot)
            </span>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0 flex-wrap sm:flex-nowrap w-full sm:w-auto justify-end">
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Filtrovat zakázku (#, model)..."
              className="h-8 px-2.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] rounded-sm focus:outline-none focus:border-blue-500 w-44 sm:w-52"
            />

            <button
              type="button"
              onClick={fetchAssets}
              className="h-8 w-8 bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] transition-colors rounded-sm flex items-center justify-center"
              title="Aktualizovat"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => handleGenerateNew(activeTab === 'posts' ? 'CAROUSEL' : 'REEL')}
              disabled={generating}
              className="h-8 px-3.5 bg-blue-600 hover:bg-blue-500 text-white text-[10px] sm:text-[11px] font-medium tracking-[0.15em] uppercase flex items-center gap-1.5 rounded-sm shadow-sm transition-all disabled:opacity-50 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5 text-blue-200" />
              <span>{generating ? 'Generuji...' : activeTab === 'posts' ? 'Nový Post (AI)' : 'Nový Reel (AI)'}</span>
            </button>
          </div>
        </div>

        <p className="text-[10px] text-[var(--text-faint)] uppercase tracking-wider hidden sm:block">
          Automaticky vygenerované Reels a Posty. Zkontrolujte, upravte a jedním klikem naplánujte.
        </p>
      </div>

      {/* Feedback Banner */}
      {feedbackMsg && (
        <div className={`p-4 border text-xs flex items-center gap-2.5 transition-all ${
          feedbackMsg.type === 'success' ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400' :
          feedbackMsg.type === 'error' ? 'bg-red-500/10 border-red-500/40 text-red-400' :
          'bg-blue-500/10 border-blue-500/40 text-blue-400'
        }`}>
          {feedbackMsg.type === 'success' ? <Check className="w-4 h-4 flex-shrink-0" /> : <AlertCircle className="w-4 h-4 flex-shrink-0" />}
          <span>{feedbackMsg.text}</span>
        </div>
      )}

      {/* Tabs Navigation - Perfectly Centered Swiss Atelier Bar */}
      <div className="flex items-stretch border-b border-[var(--border-color)]">
        <button
          type="button"
          onClick={() => setActiveTab('reels')}
          className={`flex-1 py-2.5 sm:py-3 text-[11px] sm:text-xs uppercase tracking-[0.14em] font-semibold transition-all border-b-2 flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap min-w-0 outline-none focus:outline-none focus:ring-0 active:outline-none select-none -mb-px touch-manipulation leading-none ${
            activeTab === 'reels'
              ? 'border-blue-500 text-blue-500 dark:text-blue-400 bg-blue-500/5'
              : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)]/30'
          }`}
        >
          <Film className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="truncate">Reel</span>
          <span className={`px-1.5 py-0.5 rounded-sm text-[9.5px] font-mono transition-colors flex-shrink-0 leading-none ${
            activeTab === 'reels'
              ? 'bg-blue-500/15 text-blue-500 dark:text-blue-400 font-semibold'
              : 'bg-[var(--bg-main)] text-[var(--text-faint)] border border-[var(--border-color)]'
          }`}>
            {reelsAssets.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('posts')}
          className={`flex-1 py-2.5 sm:py-3 text-[11px] sm:text-xs uppercase tracking-[0.14em] font-semibold transition-all border-b-2 flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap min-w-0 outline-none focus:outline-none focus:ring-0 active:outline-none select-none -mb-px touch-manipulation leading-none ${
            activeTab === 'posts'
              ? 'border-blue-500 text-blue-500 dark:text-blue-400 bg-blue-500/5'
              : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)]/30'
          }`}
        >
          <ImageIcon className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="truncate">Post</span>
          <span className={`px-1.5 py-0.5 rounded-sm text-[9.5px] font-mono transition-colors flex-shrink-0 leading-none ${
            activeTab === 'posts'
              ? 'bg-blue-500/15 text-blue-500 dark:text-blue-400 font-semibold'
              : 'bg-[var(--bg-main)] text-[var(--text-faint)] border border-[var(--border-color)]'
          }`}>
            {postAssets.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('scheduled')}
          className={`flex-1 py-2.5 sm:py-3 text-[11px] sm:text-xs uppercase tracking-[0.14em] font-semibold transition-all border-b-2 flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap min-w-0 outline-none focus:outline-none focus:ring-0 active:outline-none select-none -mb-px touch-manipulation leading-none ${
            activeTab === 'scheduled'
              ? 'border-emerald-500 text-emerald-500 dark:text-emerald-400 bg-emerald-500/5'
              : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)]/30'
          }`}
        >
          <Calendar className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="truncate">Naplánováno</span>
          <span className={`px-1.5 py-0.5 rounded-sm text-[9.5px] font-mono transition-colors flex-shrink-0 leading-none ${
            activeTab === 'scheduled'
              ? 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-400 font-semibold'
              : 'bg-[var(--bg-main)] text-[var(--text-faint)] border border-[var(--border-color)]'
          }`}>
            {scheduledAssets.length}
          </span>
        </button>
      </div>

      {/* REELS VIEW */}
      {activeTab === 'reels' && (
        <div className="space-y-6">
          {reelsAssets.length === 0 ? (
            <div className="p-16 border border-dashed border-[var(--border-strong)] text-center bg-[var(--bg-card)] space-y-3">
              <Film className="w-10 h-10 text-[var(--text-muted)] mx-auto" />
              <h3 className="text-xs uppercase tracking-widest font-semibold text-[var(--text-main)]">Žádné Reels ke schválení</h3>
              <p className="text-[11px] text-[var(--text-faint)] max-w-sm mx-auto">
                Všechny Reels byly naplánovány nebo publikovány. Klikněte nahoře na „Nový Reel (AI)“ pro vygenerování nového návrhu z dílny.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
              {reelsAssets.map(asset => {
                let candidates: HookCandidate[] = [];
                try {
                  if (asset.kandidati_json) candidates = JSON.parse(asset.kandidati_json);
                } catch {}

                const currentCaption = captionEdits[asset.id] !== undefined ? captionEdits[asset.id] : (asset.titulek || '');

                return (
                  <Card key={asset.id} className="p-6 space-y-6 border-[var(--border-strong)] flex flex-col justify-between">
                    {/* Header */}
                    <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 bg-pink-500/10 text-pink-400 border border-pink-500/30 text-[9px] font-bold uppercase tracking-wider">
                            Reel 9:16
                          </span>
                          <span className="text-[11px] font-bold text-[var(--text-main)] uppercase tracking-wider">
                            {asset.zakazka?.znacka} {asset.zakazka?.model || 'Vintage'}
                          </span>
                        </div>
                        <p className="text-[10px] text-[var(--text-faint)] mt-1">
                          Zakázka #{asset.zakazka_id} • Fáze: {asset.faze}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 px-2.5 py-1 bg-[var(--bg-main)] border border-[var(--border-color)] rounded text-[10px] text-emerald-400 font-mono">
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>ASMR Zvuk Aktivní</span>
                      </div>
                    </div>

                    {/* Preview Box & Hook Candidate Selector */}
                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
                      {/* Real Reel Video Preview */}
                      <div className="sm:col-span-2 aspect-[9/16] bg-zinc-950 border border-[var(--border-strong)] relative flex flex-col items-center justify-center overflow-hidden rounded group shadow-inner">
                        {asset.video_cesta ? (
                          <div className="relative w-full h-full">
                            <video
                              key={`${asset.id}-${asset.hook_index}`}
                              src={`/api/media/video?assetId=${asset.id}`}
                              controls
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-cover"
                            />
                            {/* Top Hook Badge */}
                            <div className="absolute top-2 left-2 z-10 pointer-events-none">
                              <span className="px-2 py-0.5 bg-black/75 backdrop-blur rounded text-[9px] font-mono text-pink-400 font-bold border border-pink-500/30">
                                9:16 ASMR Master
                              </span>
                            </div>

                            {/* Safe Zone Toggle Button */}
                            <button
                              type="button"
                              onClick={() => setShowSafeZone(prev => ({ ...prev, [asset.id]: !prev[asset.id] }))}
                              className={`absolute top-2 right-2 z-10 px-1.5 py-0.5 rounded text-[8.5px] font-mono uppercase tracking-wider border transition-colors ${
                                showSafeZone[asset.id]
                                  ? 'bg-blue-600 text-white border-blue-400 shadow'
                                  : 'bg-black/75 text-zinc-300 border-white/20 hover:bg-black/90'
                              }`}
                              title="Zobrazit Instagram Safe Zone"
                            >
                              Safe Zone
                            </button>

                            {/* Instagram Safe Zone Visual Overlay */}
                            {showSafeZone[asset.id] && (
                              <div className="absolute inset-0 pointer-events-none z-10 border border-blue-400/40 flex flex-col justify-between p-2">
                                <div className="h-10 border-b border-dashed border-blue-400/50 flex items-center justify-center">
                                  <span className="text-[8px] font-mono uppercase tracking-wider text-blue-300 bg-black/70 px-1 rounded">Horní UI (Profil / Hledat)</span>
                                </div>
                                <div className="self-end w-10 h-28 border border-dashed border-blue-400/50 flex items-center justify-center mb-10 mr-1">
                                  <span className="text-[7.5px] font-mono text-blue-300 -rotate-90">Ikony (Like)</span>
                                </div>
                                <div className="h-16 border-t border-dashed border-blue-400/50 flex items-center justify-center">
                                  <span className="text-[8px] font-mono uppercase tracking-wider text-blue-300 bg-black/70 px-1 rounded">Spodní UI (Titulek / Audio)</span>
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="p-4 text-center space-y-2">
                            <Film className="w-8 h-8 text-pink-500/60 mx-auto" />
                            <span className="text-[11px] uppercase font-bold text-zinc-300 block">Záběry z dílny</span>
                            <p className="text-[9px] text-[var(--text-faint)]">Připraveno ke střihu a ASMR masteringu</p>
                            <button
                              type="button"
                              onClick={() => handleRenderVideo(asset.id, asset.hook_index)}
                              disabled={renderingAssetId === asset.id}
                              className="px-3 py-1.5 bg-pink-600 hover:bg-pink-500 disabled:opacity-50 text-white text-[10px] font-bold uppercase tracking-wider transition-colors inline-flex items-center gap-1.5 rounded shadow mt-2"
                            >
                              <Film className={`w-3.5 h-3.5 ${renderingAssetId === asset.id ? 'animate-spin' : ''}`} />
                              {renderingAssetId === asset.id ? 'Stříhám video...' : 'Sestříhat video (AI)'}
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Hook Options & Specs */}
                      <div className="sm:col-span-3 space-y-3 flex flex-col justify-between">
                        <div>
                          <div className="flex items-center justify-between mb-2">
                            <label className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold">
                              Výběr úvodního Hooku (První 2 sekundy):
                            </label>
                            <button
                              type="button"
                              onClick={() => handleRenderVideo(asset.id, asset.hook_index)}
                              disabled={renderingAssetId === asset.id}
                              className="text-[9px] uppercase tracking-wider text-pink-400 hover:text-pink-300 font-bold flex items-center gap-1 transition-colors"
                              title="Znovu sestříhá video"
                            >
                              <RefreshCw className={`w-3 h-3 ${renderingAssetId === asset.id ? 'animate-spin' : ''}`} />
                              {renderingAssetId === asset.id ? 'Stříhám...' : 'Přestříhat'}
                            </button>
                          </div>
                          
                          <div className="space-y-1.5">
                            {candidates.slice(0, 3).map((c, idx) => (
                              <button
                                key={idx}
                                type="button"
                                disabled={renderingAssetId === asset.id}
                                onClick={() => handleRenderVideo(asset.id, idx)}
                                className={`w-full p-2.5 text-left border text-xs transition-colors flex items-center justify-between ${
                                  idx === asset.hook_index 
                                    ? 'bg-pink-500/10 border-pink-500/50 text-pink-300 font-semibold' 
                                    : 'bg-[var(--bg-main)] border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)]'
                                }`}
                              >
                                <span className="truncate pr-2">{c.label}</span>
                                <span className="font-mono text-[10px] text-zinc-400 flex-shrink-0">{c.score}%</span>
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* AI Instructions Box */}
                        <div className="space-y-2 pt-2 border-t border-[var(--border-color)]">
                          <label className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold flex items-center gap-1">
                            <Sparkles className="w-3 h-3 text-amber-400" /> Příkaz pro AI (Úprava textu):
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={customPrompts[asset.id] || ''}
                              onChange={e => setCustomPrompts({ ...customPrompts, [asset.id]: e.target.value })}
                              onKeyDown={e => { if (e.key === 'Enter') handleRefineWithAI(asset); }}
                              placeholder="Např. zkrať text, zvýrazni 305° amplitudu..."
                              className="flex-1 px-3 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-pink-500 rounded-sm"
                            />
                            <button
                              type="button"
                              onClick={() => handleRefineWithAI(asset)}
                              className="px-3 py-1.5 bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] text-[10px] font-bold uppercase transition-colors rounded-sm"
                            >
                              Upravit
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Editable Caption */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold">
                          Popisek pro Instagram:
                        </label>
                        <button
                          type="button"
                          onClick={() => handleCopyCaption(asset.id, currentCaption)}
                          className="text-[9.5px] uppercase font-mono tracking-wider font-semibold text-blue-500 dark:text-blue-400 hover:underline flex items-center gap-1"
                        >
                          {copiedCaptionId === asset.id ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedCaptionId === asset.id ? 'Zkopírováno' : 'Kopírovat popisek'}</span>
                        </button>
                      </div>
                      <textarea
                        value={currentCaption}
                        onChange={e => setCaptionEdits({ ...captionEdits, [asset.id]: e.target.value })}
                        rows={3}
                        className="w-full p-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-pink-500 font-sans resize-none leading-relaxed rounded-sm"
                      />
                    </div>

                    {/* Review Decision Bar (Single row: #n on far left, buttons together on right) */}
                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border-color)]">
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <span className="text-[11px] font-mono font-bold text-[var(--text-faint)]">
                          #{asset.id}
                        </span>
                        <span className="hidden xs:inline-flex px-1.5 py-0.5 rounded-sm text-[8.5px] font-mono tracking-wider uppercase bg-amber-500/10 border border-amber-500/30 text-amber-500 font-semibold">
                          Čeká
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => handleReject(asset.id)}
                          disabled={rejectingId === asset.id}
                          className="h-8 px-3 bg-[var(--bg-card)] hover:bg-red-500/10 border border-[var(--border-color)] hover:border-red-500/40 text-[var(--text-muted)] hover:text-red-400 text-[10.5px] sm:text-[11px] font-medium tracking-[0.15em] uppercase rounded-sm transition-colors flex items-center gap-1.5 touch-manipulation disabled:opacity-50"
                          title="Odmítnout a smazat tento návrh"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>{rejectingId === asset.id ? 'Mazání...' : 'Odmítnout'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openScheduleModal(asset)}
                          className="h-8 px-3.5 sm:px-4 bg-emerald-600 hover:bg-emerald-500 text-white text-[10.5px] sm:text-[11px] font-medium tracking-[0.15em] uppercase rounded-sm shadow-sm flex items-center gap-1.5 transition-colors touch-manipulation"
                          title="Schválit a naplánovat čas publikace na Instagram"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Schválit</span>
                        </button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* POSTS & CAROUSEL VIEW */}
      {activeTab === 'posts' && (
        <div className="space-y-6">
          {postAssets.length === 0 ? (
            <div className="p-16 border border-dashed border-[var(--border-strong)] text-center bg-[var(--bg-card)] space-y-3">
              <ImageIcon className="w-10 h-10 text-[var(--text-muted)] mx-auto" />
              <h3 className="text-xs uppercase tracking-widest font-semibold text-[var(--text-main)]">Žádné fotoposty ke schválení</h3>
              <p className="text-[11px] text-[var(--text-faint)] max-w-sm mx-auto">
                Všechny posty byly naplánovány. Klikněte nahoře na „Nový Post (AI)“ a systém připraví karusel fotek z databáze zakázek.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-8">
              {postAssets.map(asset => {
                const currentCaption = captionEdits[asset.id] !== undefined ? captionEdits[asset.id] : (asset.titulek || '');

                return (
                  <Card key={asset.id} className="p-6 space-y-6 border-[var(--border-strong)] flex flex-col justify-between">
                    {/* Header */}
                    <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 bg-purple-500/10 text-purple-400 border border-purple-500/30 text-[9px] font-bold uppercase tracking-wider">
                            Karusel (4 Slidy)
                          </span>
                          <span className="text-[11px] font-bold text-[var(--text-main)] uppercase tracking-wider">
                            {asset.zakazka?.znacka} {asset.zakazka?.model || 'Kolekce'}
                          </span>
                        </div>
                        <p className="text-[10px] text-[var(--text-faint)] mt-1">
                          Zakázka #{asset.zakazka_id} • Fáze: {asset.faze}
                        </p>
                      </div>

                      <span className="text-[10px] font-mono text-purple-400 border border-purple-500/30 px-2 py-0.5 bg-purple-500/10">
                        HD 4:5 Formát
                      </span>
                    </div>

                    {/* Carousel Visual Slides Mockup */}
                    <div className="space-y-2">
                      <span className="text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold block">
                        Obsah karuselu (Automaticky sestavené slidy):
                      </span>
                      <div className="grid grid-cols-4 gap-2">
                        <div className="aspect-[4/5] bg-zinc-900 border border-[var(--border-strong)] rounded flex flex-col items-center justify-center p-2 text-center relative overflow-hidden">
                          <span className="text-[9px] font-mono text-zinc-400 font-bold">Slide 1</span>
                          <span className="text-[8px] text-[var(--text-faint)] mt-1">Celoobrazové foto hodinek</span>
                        </div>
                        <div className="aspect-[4/5] bg-zinc-900 border border-[var(--border-strong)] rounded flex flex-col items-center justify-center p-2 text-center relative overflow-hidden">
                          <span className="text-[9px] font-mono text-zinc-400 font-bold">Slide 2</span>
                          <span className="text-[8px] text-[var(--text-faint)] mt-1">Makro detail ciferníku</span>
                        </div>
                        <div className="aspect-[4/5] bg-zinc-900 border border-[var(--border-strong)] rounded flex flex-col items-center justify-center p-2 text-center relative overflow-hidden">
                          <span className="text-[9px] font-mono text-zinc-400 font-bold">Slide 3</span>
                          <span className="text-[8px] text-[var(--text-faint)] mt-1">Otevřený strojek po servisu</span>
                        </div>
                        <div className="aspect-[4/5] bg-zinc-900 border border-[var(--border-strong)] rounded flex flex-col items-center justify-center p-2 text-center relative overflow-hidden">
                          <span className="text-[9px] font-mono text-emerald-400 font-bold">Slide 4</span>
                          <span className="text-[8px] text-[var(--text-faint)] mt-1">Vibrograf certifikát chodu</span>
                        </div>
                      </div>
                    </div>

                    {/* Custom Prompt */}
                    <div className="space-y-2 pt-2 border-t border-[var(--border-color)]">
                      <label className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold flex items-center gap-1">
                        <Sparkles className="w-3 h-3 text-amber-400" /> Příkaz pro AI (Úprava textu postu):
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={customPrompts[asset.id] || ''}
                          onChange={e => setCustomPrompts({ ...customPrompts, [asset.id]: e.target.value })}
                          onKeyDown={e => { if (e.key === 'Enter') handleRefineWithAI(asset); }}
                          placeholder="Např. přidej odkaz na náš web, zdůrazni nově vyměněné originální sklíčko..."
                          className="flex-1 px-3 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-purple-500"
                        />
                        <button
                          type="button"
                          onClick={() => handleRefineWithAI(asset)}
                          className="px-3 py-1.5 bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-main)] text-[10px] font-bold uppercase transition-colors rounded-sm"
                        >
                          Upravit
                        </button>
                      </div>
                    </div>

                    {/* Editable Caption */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold">
                          Popisek karuselu:
                        </label>
                        <button
                          type="button"
                          onClick={() => handleCopyCaption(asset.id, currentCaption)}
                          className="text-[9.5px] uppercase font-mono tracking-wider font-semibold text-purple-500 dark:text-purple-400 hover:underline flex items-center gap-1"
                        >
                          {copiedCaptionId === asset.id ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedCaptionId === asset.id ? 'Zkopírováno' : 'Kopírovat popisek'}</span>
                        </button>
                      </div>
                      <textarea
                        value={currentCaption}
                        onChange={e => setCaptionEdits({ ...captionEdits, [asset.id]: e.target.value })}
                        rows={3}
                        className="w-full p-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-purple-500 font-sans resize-none leading-relaxed rounded-sm"
                      />
                    </div>

                    {/* Review Decision Bar (Single row: #n on far left, buttons together on right) */}
                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border-color)]">
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <span className="text-[11px] font-mono font-bold text-[var(--text-faint)]">
                          #{asset.id}
                        </span>
                        <span className="hidden xs:inline-flex px-1.5 py-0.5 rounded-sm text-[8.5px] font-mono tracking-wider uppercase bg-amber-500/10 border border-amber-500/30 text-amber-500 font-semibold">
                          Čeká
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => handleReject(asset.id)}
                          disabled={rejectingId === asset.id}
                          className="h-8 px-3 bg-[var(--bg-card)] hover:bg-red-500/10 border border-[var(--border-color)] hover:border-red-500/40 text-[var(--text-muted)] hover:text-red-400 text-[10.5px] sm:text-[11px] font-medium tracking-[0.15em] uppercase rounded-sm transition-colors flex items-center gap-1.5 touch-manipulation disabled:opacity-50"
                          title="Odmítnout a smazat tento návrh"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>{rejectingId === asset.id ? 'Mazání...' : 'Odmítnout'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openScheduleModal(asset)}
                          className="h-8 px-3.5 sm:px-4 bg-emerald-600 hover:bg-emerald-500 text-white text-[10.5px] sm:text-[11px] font-medium tracking-[0.15em] uppercase rounded-sm shadow-sm flex items-center gap-1.5 transition-colors touch-manipulation"
                          title="Schválit a naplánovat čas publikace na Instagram"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Schválit</span>
                        </button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SCHEDULED (AUTOPILOT) VIEW */}
      {activeTab === 'scheduled' && (
        <div className="space-y-6">
          {scheduledAssets.length === 0 ? (
            <div className="p-16 border border-dashed border-[var(--border-strong)] text-center bg-[var(--bg-card)] space-y-3">
              <Calendar className="w-10 h-10 text-[var(--text-muted)] mx-auto" />
              <h3 className="text-xs uppercase tracking-widest font-semibold text-[var(--text-main)]">Žádné naplánované příspěvky</h3>
              <p className="text-[11px] text-[var(--text-faint)] max-w-sm mx-auto">
                Přejděte do záložky Reels nebo Posty, vyberte obsah a klikněte na <strong>Okay — Naplánovat na IG</strong>.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {scheduledAssets.map(asset => (
                <Card key={asset.id} className="p-4 sm:p-5 bg-[var(--bg-card)] border border-[var(--border-strong)] border-l-2 border-l-emerald-500 space-y-3 rounded-none shadow-sm">
                  {/* Top Bar: Brand & Model + Type Badge + Scheduled Date/Time Badge */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[var(--border-color)] pb-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-2 py-0.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 text-[9px] font-semibold uppercase tracking-wider font-mono flex-shrink-0">
                        {asset.typ === 'REEL' ? 'Reel 9:16' : 'Post'}
                      </span>
                      <h4 className="text-xs sm:text-sm font-semibold text-[var(--text-main)] uppercase tracking-wide truncate">
                        {asset.zakazka?.znacka} {asset.zakazka?.model || ''}
                      </h4>
                    </div>

                    <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-mono text-[11px] font-semibold flex-shrink-0 self-start sm:self-auto">
                      <Clock className="w-3.5 h-3.5" />
                      <span>
                        {asset.schvaleno_kdy 
                          ? new Date(asset.schvaleno_kdy).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) 
                          : 'Podle kalendáře'}
                      </span>
                    </div>
                  </div>

                  {/* Caption preview */}
                  {asset.titulek && (
                    <p className="text-xs text-[var(--text-muted)] line-clamp-2 leading-relaxed bg-[var(--bg-main)] p-2.5 border border-[var(--border-color)]">
                      {asset.titulek}
                    </p>
                  )}

                  {/* Bottom Bar: Status pill & Reschedule action */}
                  <div className="flex items-center justify-between gap-3 text-[10px] pt-0.5">
                    <div className="flex items-center gap-2 text-emerald-400 font-mono">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span className="uppercase tracking-wider font-semibold text-[9.5px]">Meta API Autopilot Aktivní</span>
                      <span className="text-[var(--text-faint)] hidden sm:inline text-[9px]">— publikace proběhne v nastavený čas</span>
                    </div>

                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => openScheduleModal(asset)}
                        className="text-[10px] text-blue-400 hover:text-blue-300 uppercase tracking-wider font-semibold hover:underline touch-manipulation"
                      >
                        Změnit čas
                      </button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SCHEDULE MODAL (CAS POSTNUTI) - Ultra-compact, fits iPhone landscape 100% with ZERO scrolling */}
      {mounted && scheduleModalOpen && targetAsset && createPortal(
        <div 
          className="fixed inset-0 bg-black/80 backdrop-blur-md z-[99999] flex items-center justify-center p-3 select-none"
          style={{ touchAction: 'none', overscrollBehavior: 'none' }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setScheduleModalOpen(false);
          }}
        >
          <Card 
            className="w-full max-w-[560px] p-3 sm:p-4 bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-2xl relative flex flex-col justify-between gap-2.5 rounded-none animate-in fade-in zoom-in-95 overflow-hidden touch-none overscroll-none"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2 flex-shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Calendar className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-[var(--text-main)] truncate leading-tight">
                    Čas publikace na Instagram
                  </h3>
                  <p className="text-[9.5px] text-[var(--text-faint)] truncate font-mono">
                    {targetAsset.typ === 'REEL' ? 'Reel 9:16' : 'Post'} • {targetAsset.zakazka?.znacka} {targetAsset.zakazka?.model || ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setScheduleModalOpen(false)}
                className="h-6 w-6 rounded-none flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-main)] hover:bg-[var(--bg-hover)] transition-colors flex-shrink-0 touch-manipulation"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 2-Column Ultra-Compact Body for Landscape & Desktop */}
            <div className="grid grid-cols-2 gap-3 items-start flex-shrink-0">
              {/* Col 1: Rychlé časy (vždy 2x2 grid pro minimální výšku) */}
              <div className="space-y-1">
                <label className="block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold">
                  Doporučené časy:
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPresetTime(0, 18, 0)}
                    className="px-2 py-1 bg-[var(--bg-main)] hover:bg-blue-600/10 border border-[var(--border-color)] hover:border-blue-500/50 text-left transition-colors touch-manipulation flex flex-col justify-center h-9"
                  >
                    <span className="font-semibold block text-[10px] text-[var(--text-main)] leading-none">Dnes 18:00</span>
                    <span className="text-[7.5px] text-[var(--text-faint)] uppercase font-mono mt-0.5">Večerní Prime</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPresetTime(24, 12, 0)}
                    className="px-2 py-1 bg-[var(--bg-main)] hover:bg-blue-600/10 border border-[var(--border-color)] hover:border-blue-500/50 text-left transition-colors touch-manipulation flex flex-col justify-center h-9"
                  >
                    <span className="font-semibold block text-[10px] text-[var(--text-main)] leading-none">Zítra 12:00</span>
                    <span className="text-[7.5px] text-[var(--text-faint)] uppercase font-mono mt-0.5">Polední pauza</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPresetTime(24, 19, 30)}
                    className="px-2 py-1 bg-[var(--bg-main)] hover:bg-blue-600/10 border border-[var(--border-color)] hover:border-blue-500/50 text-left transition-colors touch-manipulation flex flex-col justify-center h-9"
                  >
                    <span className="font-semibold block text-[10px] text-[var(--text-main)] leading-none">Zítra 19:30</span>
                    <span className="text-[7.5px] text-[var(--text-faint)] uppercase font-mono mt-0.5">Večerní špička</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPresetTime(48, 10, 30)}
                    className="px-2 py-1 bg-[var(--bg-main)] hover:bg-blue-600/10 border border-[var(--border-color)] hover:border-blue-500/50 text-left transition-colors touch-manipulation flex flex-col justify-center h-9"
                  >
                    <span className="font-semibold block text-[10px] text-[var(--text-main)] leading-none">Víkend 10:30</span>
                    <span className="text-[7.5px] text-[var(--text-faint)] uppercase font-mono mt-0.5">Dopoledne</span>
                  </button>
                </div>
              </div>

              {/* Col 2: Přesné datum & čas + Meta Info */}
              <div className="space-y-1.5">
                <div>
                  <label className="block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1">
                    Přesné datum a čas:
                  </label>
                  <input
                    type="datetime-local"
                    value={scheduledDateTime}
                    onChange={e => setScheduledDateTime(e.target.value)}
                    className="w-full px-2 py-1 h-8 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 font-mono"
                  />
                </div>

                <div className="p-1.5 bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 flex items-start gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 flex-shrink-0 text-emerald-400 mt-0.5" />
                  <div className="text-[8.5px] text-[var(--text-muted)] leading-tight">
                    <span className="font-semibold text-emerald-400 uppercase tracking-wider block">Meta Autopilot:</span>
                    Odeslání a publikace proběhne automaticky přes Graph API.
                  </div>
                </div>
              </div>
            </div>

            {/* Footer Actions */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-color)] flex-shrink-0">
              <button
                type="button"
                onClick={() => setScheduleModalOpen(false)}
                className="h-7 px-3 text-[10px] font-semibold tracking-wider uppercase border border-[var(--border-color)] hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-main)] transition-colors touch-manipulation"
              >
                Zrušit
              </button>
              <button
                type="button"
                onClick={confirmSchedule}
                disabled={scheduling || !scheduledDateTime}
                className="h-7 px-4 bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-[10px] uppercase tracking-wider flex items-center gap-1.5 shadow-sm transition-colors disabled:opacity-50 touch-manipulation"
              >
                <Check className="w-3 h-3" />
                <span>{scheduling ? 'Plánuji...' : 'Potvrdit a naplánovat'}</span>
              </button>
            </div>
          </Card>
        </div>,
        document.body
      )}

    </div>
  );
}
