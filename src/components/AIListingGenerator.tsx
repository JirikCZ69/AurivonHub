'use client';

import { useState } from 'react';
import { Sparkles, Copy, Check, ChevronDown, ChevronUp } from 'lucide-react';
import { Card } from './ui/Card';

type Props = {
  orderId: number;
  initialEbayId?: string | null;
  initialChronoId?: string | null;
  initialIgUrl?: string | null;
};

type Outputs = { chrono24?: string; ebay?: string; instagram?: string; source?: 'gemini' | 'ollama' | 'template' };

const SOURCE_LABEL: Record<NonNullable<Outputs['source']>, string> = {
  gemini: 'Gemini AI',
  ollama: 'Lokální AI (Ollama)',
  template: 'Šablona bez AI — AI není dostupná',
};

export function AIListingGenerator({ orderId, initialEbayId, initialChronoId, initialIgUrl }: Props) {
  const [notes, setNotes] = useState('');
  const [generating, setGenerating] = useState(false);
  const [outputs, setOutputs] = useState<Outputs | null>(null);
  const [activeTab, setActiveTab] = useState<'ebay' | 'chrono24' | 'instagram'>('ebay');
  const [copied, setCopied] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Platform Links
  const [ebayId, setEbayId] = useState(initialEbayId || '');
  const [chronoId, setChronoId] = useState(initialChronoId || '');
  const [igUrl, setIgUrl] = useState(initialIgUrl || '');
  const [savingLink, setSavingLink] = useState(false);

  const handleGenerate = async () => {
    setGenerating(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/orders/${orderId}/ai-listing`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes }),
      });
      const data = await res.json();
      if (res.ok) {
        setOutputs(data);
      } else {
        setMessage({ kind: 'error', text: data.error || 'Generování textů selhalo' });
      }
    } catch {
      setMessage({ kind: 'error', text: 'Chyba při komunikaci s AI generátorem.' });
    } finally {
      setGenerating(false);
    }
  };

  const handleCopy = () => {
    if (!outputs || !outputs[activeTab]) return;
    navigator.clipboard.writeText(outputs[activeTab] || '');
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const savePlatformId = async (field: 'ebayItemId' | 'chrono24Id' | 'instagramUrl', value: string) => {
    setSavingLink(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        // Prázdná hodnota = null (ID jsou v DB unikátní, dvě prázdná '' by kolidovala).
        body: JSON.stringify({ [field]: value.trim() || null }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Uložení selhalo (ID už možná používá jiná zakázka)');
      }
      setMessage({ kind: 'ok', text: 'Uloženo' });
      setTimeout(() => setMessage(null), 2000);
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : 'Uložení selhalo' });
    } finally {
      setSavingLink(false);
    }
  };

  return (
    <Card className="p-4 sm:p-5 space-y-4">
      {/* Header & Quick Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-500 flex-shrink-0" />
            <h2 className="text-[11px] sm:text-xs font-bold uppercase tracking-widest text-[var(--text-main)] truncate">
              AI Popisy pro prodej
            </h2>
          </div>
          <p className="text-[10px] text-[var(--text-muted)] mt-0.5">
            Texty pro prodejní kanály eBay, Chrono24 a Instagram.
          </p>
        </div>

        <button
          type="button"
          onClick={handleGenerate}
          disabled={generating}
          className="h-8 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[10px] uppercase tracking-wider font-bold rounded-sm transition-colors flex items-center justify-center gap-1.5 shadow-sm whitespace-nowrap touch-manipulation flex-shrink-0"
        >
          <Sparkles className="w-3.5 h-3.5 text-blue-200" />
          <span>{generating ? 'Generuji...' : outputs ? 'Přegenerovat' : 'Vygenerovat texty'}</span>
        </button>
      </div>

      {/* Tabs & Output Area */}
      <div className="space-y-3">
        {/* Platform Selector & Copy Button */}
        <div className="flex items-center justify-between border-b border-[var(--border-color)] pb-2 flex-wrap gap-2">
          <div className="flex items-center gap-1 sm:gap-2">
            {(
              [
                { key: 'ebay', label: 'eBay • EN' },
                { key: 'chrono24', label: 'Chrono24 • EN' },
                { key: 'instagram', label: 'Instagram • CZ' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`px-2.5 py-1 text-[10px] sm:text-[10.5px] font-semibold uppercase tracking-wider transition-colors rounded-sm border ${
                  activeTab === tab.key
                    ? 'bg-blue-500/10 border-blue-500/40 text-blue-500 dark:text-blue-400'
                    : 'border-transparent text-[var(--text-faint)] hover:text-[var(--text-main)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {outputs && outputs[activeTab] && (
            <button
              type="button"
              onClick={handleCopy}
              className="h-7 px-2.5 bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] text-[var(--text-main)] border border-[var(--border-strong)] text-[10px] font-semibold uppercase tracking-wider rounded-sm flex items-center gap-1.5 transition-colors touch-manipulation"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3 text-[var(--text-muted)]" />}
              <span>{copied ? 'Zkopírováno' : 'Kopírovat'}</span>
            </button>
          )}
        </div>

        {message && (
          <p role="status" className={`text-[10.5px] ${message.kind === 'error' ? 'text-red-400' : 'text-emerald-500'}`}>{message.text}</p>
        )}
        {outputs?.source && (
          <p className={`text-[9.5px] uppercase tracking-wider ${outputs.source === 'template' ? 'text-amber-500' : 'text-[var(--text-faint)]'}`}>
            Zdroj: {SOURCE_LABEL[outputs.source]} · text vychází jen z údajů v zakázce, před zveřejněním ho zkontrolujte
          </p>
        )}

        {/* Text Display */}
        {outputs ? (
          <textarea
            value={outputs[activeTab] || ''}
            onChange={(e) => setOutputs({ ...outputs, [activeTab]: e.target.value })}
            rows={8}
            className="w-full p-3 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 font-mono resize-none rounded-sm leading-relaxed"
            placeholder="Zde se zobrazí vygenerovaný prodejní text..."
          />
        ) : (
          <div className="py-8 px-4 text-center border border-dashed border-[var(--border-color)] rounded-sm bg-[var(--bg-main)]/40 space-y-1.5">
            <Sparkles className="w-5 h-5 text-amber-500/50 mx-auto" />
            <p className="text-[11px] font-medium text-[var(--text-muted)] uppercase tracking-wider">
              Zatím nebyl vygenerován text
            </p>
            <p className="text-[9.5px] text-[var(--text-faint)] max-w-sm mx-auto">
              Klikněte na <strong>Vygenerovat texty</strong> pro tvorbu prodejních popisů dle parametrů zakázky.
            </p>
          </div>
        )}
      </div>

      {/* Expandable Extra Settings */}
      <div className="border-t border-[var(--border-color)] pt-2.5">
        <button
          type="button"
          onClick={() => setShowOptions(!showOptions)}
          className="text-[10px] uppercase tracking-wider font-semibold text-[var(--text-muted)] hover:text-[var(--text-main)] flex items-center gap-1.5 transition-colors py-1"
        >
          <span>{showOptions ? 'Skrýt instrukce a ID kanálů' : 'Vlastní instrukce a ID kanálů'}</span>
          {showOptions ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>

        {showOptions && (
          <div className="mt-3 space-y-3.5 pt-1 animate-in fade-in duration-200">
            {/* Custom AI Instruction */}
            <div>
              <label className="block text-[9px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1">
                Dodatečné instrukce pro AI:
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Např. Zdůrazni původní stav ciferníku, zmiň 1 rok záruku na servis..."
                className="w-full px-3 py-1.5 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none focus:border-blue-500 rounded-sm"
              />
              <div className="flex flex-wrap gap-1 mt-1.5">
                {[
                  { label: '✨ Zdůraznit patinu', text: 'Zdůrazni přirozenou sběratelskou patinu ciferníku.' },
                  { label: '⚙️ Po servisu', text: 'Zdůrazni provedený servis podle zapsaných prací a naměřených hodnot.' },
                  { label: '📱 Zkrátit text', text: 'Zkrať popisek na 2 stručné odstavce.' },
                ].map((chip, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setNotes((prev) => (prev ? `${prev} ${chip.text}` : chip.text))}
                    className="px-2 py-0.5 bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] border border-[var(--border-color)] text-[9px] text-[var(--text-muted)] rounded-sm transition-colors"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Platform Identifiers */}
            <div className="pt-2 border-t border-[var(--border-color)] grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1">
                  eBay Item ID
                </label>
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={ebayId}
                    onChange={(e) => setEbayId(e.target.value)}
                    placeholder="186492817291"
                    className="flex-1 min-w-0 px-2 py-1 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs font-mono text-[var(--text-main)] focus:outline-none rounded-sm"
                  />
                  <button
                    type="button"
                    onClick={() => savePlatformId('ebayItemId', ebayId)}
                    disabled={savingLink}
                    className="px-2 py-1 bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[9px] uppercase font-bold text-[var(--text-main)] rounded-sm"
                  >
                    Uložit
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1">
                  Chrono24 ID
                </label>
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={chronoId}
                    onChange={(e) => setChronoId(e.target.value)}
                    placeholder="CR-90218"
                    className="flex-1 min-w-0 px-2 py-1 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs font-mono text-[var(--text-main)] focus:outline-none rounded-sm"
                  />
                  <button
                    type="button"
                    onClick={() => savePlatformId('chrono24Id', chronoId)}
                    disabled={savingLink}
                    className="px-2 py-1 bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[9px] uppercase font-bold text-[var(--text-main)] rounded-sm"
                  >
                    Uložit
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[8.5px] uppercase tracking-widest text-[var(--text-faint)] font-bold mb-1">
                  Instagram URL
                </label>
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={igUrl}
                    onChange={(e) => setIgUrl(e.target.value)}
                    placeholder="https://instagram.com/p/..."
                    className="flex-1 min-w-0 px-2 py-1 bg-[var(--bg-main)] border border-[var(--border-strong)] text-xs text-[var(--text-main)] focus:outline-none rounded-sm"
                  />
                  <button
                    type="button"
                    onClick={() => savePlatformId('instagramUrl', igUrl)}
                    disabled={savingLink}
                    className="px-2 py-1 bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[9px] uppercase font-bold text-[var(--text-main)] rounded-sm"
                  >
                    Uložit
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
