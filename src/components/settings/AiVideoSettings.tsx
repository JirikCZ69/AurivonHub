'use client';

import { useEffect, useState } from 'react';
import { Sparkles, Loader2, Cpu, Eye, Wifi, WifiOff, CheckCircle2, AlertCircle } from 'lucide-react';
import { Card } from '@/components/ui/Card';

interface AiSettingsState {
  geminiVideo: boolean;
  aiMode: 'auto' | 'offline';
  keyConfigured: boolean;
  local: {
    ollamaOk: boolean;
    hasDeepModel: boolean;
    visionOk: boolean;
  };
}

export function AiVideoSettings() {
  const [state, setState] = useState<AiSettingsState | null>(null);
  const [savingMode, setSavingMode] = useState(false);
  const [savingVideo, setSavingVideo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSettings = () => {
    fetch('/api/settings/ai')
      .then(r => (r.ok ? r.json() : null))
      .then(d => d && setState(d))
      .catch(() => {});
  };

  useEffect(() => {
    loadSettings();
  }, []);

  const toggleAiMode = async () => {
    if (!state) return;
    setSavingMode(true);
    setError(null);
    const newMode = state.aiMode === 'offline' ? 'auto' : 'offline';
    try {
      const r = await fetch('/api/settings/ai', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiMode: newMode }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setState(d);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingMode(false);
    }
  };

  const toggleVideo = async () => {
    if (!state) return;
    setSavingVideo(true);
    setError(null);
    try {
      const r = await fetch('/api/settings/ai', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ geminiVideo: !state.geminiVideo }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setState(d);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingVideo(false);
    }
  };

  const isOffline = state?.aiMode === 'offline';

  return (
    <Card className="p-4 sm:p-5 space-y-4">
      {/* HEADER */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-color)] pb-3">
        <h2 className="text-[10.5px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-2">
          <Cpu className="w-4 h-4 text-blue-400" aria-hidden /> AI Engine & Offline Provoz
        </h2>
        {state && (
          <span
            className={`text-[9px] uppercase tracking-widest px-2.5 py-0.5 border flex items-center gap-1.5 font-semibold ${
              isOffline
                ? 'text-amber-400 border-amber-400/30 bg-amber-400/10'
                : 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10'
            }`}
          >
            {isOffline ? <WifiOff className="w-3 h-3" /> : <Wifi className="w-3 h-3" />}
            {isOffline ? '100% Offline Mód' : 'Auto (Gemini + Lokální Fallback)'}
          </span>
        )}
      </div>

      {/* DESCRIPTION & MODE TOGGLE */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[var(--text-muted)]">
        <p className="max-w-xl leading-relaxed">
          {isOffline
            ? 'Ateliér běží v čistě offline režimu. Veškeré texty a inzeráty generuje lokální Deep Model (Ollama :11434) a fotografie hodinek analyzuje lokální Vision Model (:8081). Google Gemini je zcela odpojeno.'
            : 'Výchozí režim: Při dostupném internetu generuje texty a analýzy rychlé Gemini API. Při výpadku sítě nebo vyčerpání limitu se systém automaticky přepne na lokální modely.'}
        </p>

        <button
          type="button"
          onClick={toggleAiMode}
          disabled={!state || savingMode}
          className={`h-9 px-4 text-[10.5px] font-semibold uppercase tracking-widest rounded-sm flex items-center gap-2 flex-shrink-0 transition-colors ${
            isOffline
              ? 'border border-[var(--border-strong)] text-[var(--text-main)] hover:bg-[var(--bg-hover)]'
              : 'bg-amber-600 hover:bg-amber-500 text-white'
          }`}
        >
          {savingMode ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : isOffline ? (
            <Wifi className="w-3.5 h-3.5" />
          ) : (
            <WifiOff className="w-3.5 h-3.5" />
          )}
          {isOffline ? 'Zapnout Gemini (Auto)' : 'Vynutit 100% Offline'}
        </button>
      </div>

      {/* ENGINE STATUS TILES */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
        {/* LOKÁLNÍ DEEP MODEL */}
        <div className="p-3 rounded border border-[var(--border-color)] bg-[var(--bg-main)] space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-main)] flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-indigo-400" /> Deep Model
            </span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              :11434
            </span>
          </div>
          <p className="text-[10.5px] text-[var(--text-muted)]">Ollama (deep-model:latest, 30.5B MoE)</p>
          <div className="flex items-center gap-1 text-[10px] pt-1 font-medium">
            {state?.local?.ollamaOk ? (
              <span className="text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> Lokálně připraven
              </span>
            ) : (
              <span className="text-red-400 flex items-center gap-1">
                <AlertCircle className="w-3 h-3" /> Ollama neběží
              </span>
            )}
          </div>
        </div>

        {/* LOKÁLNÍ VISION MODEL */}
        <div className="p-3 rounded border border-[var(--border-color)] bg-[var(--bg-main)] space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-main)] flex items-center gap-1.5">
              <Eye className="w-3.5 h-3.5 text-blue-400" /> Vision Model
            </span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-400 border border-blue-500/20">
              :8081
            </span>
          </div>
          <p className="text-[10.5px] text-[var(--text-muted)]">Llama-Server (Qwen3-VL-8B)</p>
          <div className="flex items-center gap-1 text-[10px] pt-1 font-medium">
            {state?.local?.visionOk ? (
              <span className="text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> Lokálně připraven
              </span>
            ) : (
              <span className="text-red-400 flex items-center gap-1">
                <AlertCircle className="w-3 h-3" /> Server neběží
              </span>
            )}
          </div>
        </div>

        {/* GOOGLE GEMINI */}
        <div className="p-3 rounded border border-[var(--border-color)] bg-[var(--bg-main)] space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-main)] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" /> Google Gemini
            </span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20">
              Cloud API
            </span>
          </div>
          <p className="text-[10.5px] text-[var(--text-muted)]">Flash-Lite & Flash (Free Tier)</p>
          <div className="flex items-center gap-1 text-[10px] pt-1 font-medium">
            {isOffline ? (
              <span className="text-[var(--text-muted)] flex items-center gap-1">
                <WifiOff className="w-3 h-3" /> Vypnuto uživatelem
              </span>
            ) : state?.keyConfigured ? (
              <span className="text-emerald-400 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> Aktivní (online)
              </span>
            ) : (
              <span className="text-red-400 flex items-center gap-1">
                <AlertCircle className="w-3 h-3" /> Chybí klíč
              </span>
            )}
          </div>
        </div>
      </div>

      {/* GEMINI VIDEO ANALÝZA (FÁZE 2) */}
      <div className="pt-3 border-t border-[var(--border-color)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-[11px] font-semibold text-[var(--text-main)]">AI analýza videa ze Studia (hledání hooku)</h3>
          <p className="text-[10.5px] text-[var(--text-muted)]">
            Hledání kandidátů na úvodní záběr (hook) přes Gemini video. Při vypnutí probíhá lokálně přes počítačové vidění.
          </p>
        </div>
        <button
          type="button"
          onClick={toggleVideo}
          disabled={!state || savingVideo || (!state.keyConfigured && !state.geminiVideo) || isOffline}
          className={`h-8 px-3 text-[10px] font-semibold uppercase tracking-wider rounded-sm flex items-center gap-1.5 disabled:opacity-50 flex-shrink-0 ${
            state?.geminiVideo
              ? 'border border-[var(--border-strong)] text-[var(--text-main)] hover:bg-[var(--bg-hover)]'
              : 'bg-blue-600 hover:bg-blue-500 text-white'
          }`}
        >
          {savingVideo && <Loader2 className="w-3 h-3 animate-spin" />}
          {state?.geminiVideo ? 'Vypnout video AI' : 'Zapnout video AI'}
        </button>
      </div>

      {error && <p className="text-[11px] text-red-400">{error}</p>}
    </Card>
  );
}
