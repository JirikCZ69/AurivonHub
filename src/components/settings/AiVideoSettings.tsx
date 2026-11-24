'use client';

import { useEffect, useState } from 'react';
import { Loader2, Wifi, WifiOff } from 'lucide-react';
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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSettings = () => {
    fetch('/api/settings/ai')
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(setState)
      .catch(() => setError('Nastavení AI se nepodařilo načíst.'));
  };

  useEffect(() => {
    loadSettings();
  }, []);

  const updateSetting = async (patch: { aiMode?: 'auto' | 'offline'; geminiVideo?: boolean }) => {
    if (!state) return;
    setSaving(true);
    setError(null);
    try {
      const r = await fetch('/api/settings/ai', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setState(d);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const isOffline = state?.aiMode === 'offline';

  return (
    <Card className="p-4 sm:p-5 space-y-3.5">
      {/* HLAVIČKA */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-color)] pb-3">
        <h2 className="text-[10.5px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-2">
          {isOffline ? <WifiOff className="w-4 h-4 text-amber-400" /> : <Wifi className="w-4 h-4 text-blue-400" />}
          AI Asistent
        </h2>

        {state && (
          <span
            className={`text-[9px] uppercase tracking-widest px-2 py-0.5 border font-semibold ${
              isOffline
                ? 'text-amber-400 border-amber-400/30 bg-amber-400/10'
                : 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10'
            }`}
          >
            {isOffline ? 'Offline' : 'Online'}
          </span>
        )}
      </div>

      {/* PŘEPÍNAČ REŽIMU */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 p-0.5 bg-[var(--bg-main)] border border-[var(--border-color)] rounded-sm w-fit">
          <button
            type="button"
            disabled={saving || !state}
            onClick={() => updateSetting({ aiMode: 'auto' })}
            className={`h-7 px-3 text-[10px] uppercase tracking-wider font-semibold rounded-sm transition-colors ${
              !isOffline
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            Automaticky
          </button>
          <button
            type="button"
            disabled={saving || !state}
            onClick={() => updateSetting({ aiMode: 'offline' })}
            className={`h-7 px-3 text-[10px] uppercase tracking-wider font-semibold rounded-sm transition-colors ${
              isOffline
                ? 'bg-amber-600 text-white shadow-sm'
                : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
            }`}
          >
            Pouze Offline
          </button>
        </div>

        {/* AI VIDEO VOLBA */}
        <button
          type="button"
          disabled={saving || !state || isOffline || !state.keyConfigured}
          onClick={() => updateSetting({ geminiVideo: !state?.geminiVideo })}
          className={`h-7 px-2.5 text-[9.5px] uppercase tracking-wider font-medium rounded-sm border transition-colors flex items-center gap-1.5 ${
            state?.geminiVideo && !isOffline
              ? 'border-emerald-500/30 text-emerald-400 bg-emerald-500/10'
              : 'border-[var(--border-color)] text-[var(--text-faint)] hover:text-[var(--text-main)]'
          }`}
          title="Analýza natáčení ze Studia přes Gemini"
        >
          {saving && <Loader2 className="w-3 h-3 animate-spin" />}
          Video AI: {state?.geminiVideo && !isOffline ? 'Zapnuto' : 'Vypnuto'}
        </button>
      </div>

      {/* JEDNODUCHÝ STAV MODELŮ */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[10px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-color)]">
        <span className="flex items-center gap-1.5">
          <span className={`w-1.5 h-1.5 rounded-full ${state?.local?.ollamaOk ? 'bg-emerald-400' : 'bg-red-400'}`} />
          Text: <strong className="text-[var(--text-main)] font-normal">{state?.local?.ollamaOk ? 'Ollama' : 'Chybí'}</strong>
        </span>

        <span className="flex items-center gap-1.5">
          <span className={`w-1.5 h-1.5 rounded-full ${state?.local?.visionOk ? 'bg-emerald-400' : 'bg-red-400'}`} />
          Zrak: <strong className="text-[var(--text-main)] font-normal">{state?.local?.visionOk ? 'Vision' : 'Chybí'}</strong>
        </span>

        <span className="flex items-center gap-1.5">
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isOffline ? 'bg-amber-400' : state?.keyConfigured ? 'bg-emerald-400' : 'bg-red-400'
            }`}
          />
          Cloud: <strong className="text-[var(--text-main)] font-normal">{isOffline ? 'Odpojen' : state?.keyConfigured ? 'Gemini' : 'Chybí klíč'}</strong>
        </span>
      </div>

      {error && <p className="text-[10.5px] text-red-400">{error}</p>}
    </Card>
  );
}
