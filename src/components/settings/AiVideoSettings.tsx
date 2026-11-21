'use client';

import { useEffect, useState } from 'react';
import { Sparkles, Loader2 } from 'lucide-react';
import { Card } from '@/components/ui/Card';

/** Fáze 2: zapnutí Gemini (free tier) pro popis videa a hodnocení hooků. Výchozí vypnuto. */
export function AiVideoSettings() {
  const [state, setState] = useState<{ geminiVideo: boolean; keyConfigured: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/settings/ai').then(r => (r.ok ? r.json() : null)).then(d => d && setState(d)).catch(() => {});
  }, []);

  const toggle = async () => {
    if (!state) return;
    setSaving(true);
    setError(null);
    try {
      const r = await fetch('/api/settings/ai', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ geminiVideo: !state.geminiVideo }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setState(s => s && { ...s, geminiVideo: d.geminiVideo });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-4 sm:p-5 space-y-3">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-color)] pb-3">
        <h2 className="text-[10.5px] font-bold uppercase tracking-widest text-[var(--text-main)] flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber-400" aria-hidden /> AI analýza videa (hledání hooku)
        </h2>
        {state && (
          <span className={`text-[9px] uppercase tracking-widest px-2 py-0.5 border ${state.geminiVideo ? 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10' : 'text-[var(--text-muted)] border-[var(--border-color)]'}`}>
            {state.geminiVideo ? 'Zapnuto' : 'Vypnuto'}
          </span>
        )}
      </div>
      {state && !state.keyConfigured && <p className="text-[11px] text-red-400">V .env.local chybí GEMINI_API_KEY.</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={toggle}
          disabled={!state || saving || (!state.keyConfigured && !state.geminiVideo)}
          className={`h-9 px-4 text-[10.5px] font-semibold uppercase tracking-widest rounded-sm flex items-center gap-1.5 disabled:opacity-50 ${state?.geminiVideo ? 'border border-[var(--border-strong)] text-[var(--text-main)] hover:bg-[var(--bg-hover)]' : 'bg-blue-600 hover:bg-blue-500 text-white'}`}
        >
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {state?.geminiVideo ? 'Vypnout Gemini' : 'Zapnout Gemini (free tier)'}
        </button>
        {error && <p className="text-[11px] text-red-400">{error}</p>}
      </div>
    </Card>
  );
}
