'use client';
import { useState, useEffect } from 'react';
import { TrendingUp, Search } from 'lucide-react';

type MarketItem = {
  id: number; brand: string; model: string; caliber?: string | null; reference?: string | null;
  serviced_avg_price?: number | null; unserviced_avg_price?: number | null; part_out_value?: number | null;
  parts_scarcity_score?: number | null; franken_risk_score?: number | null;
};
type MarketAlert = { id: number; type: string; title: string; message: string };

export default function MarketRadar() {
  const [data, setData] = useState<MarketItem[]>([]);
  const [alerts, setAlerts] = useState<MarketAlert[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Sourcing Copilot state
  const [copilotInput, setCopilotInput] = useState('');
  const [copilotGenerating, setCopilotGenerating] = useState(false);
  const [copilotResult, setCopilotResult] = useState('');

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [marketRes, alertsRes] = await Promise.all([
          fetch(`/api/market?search=${encodeURIComponent(search)}`),
          fetch('/api/market/alerts')
        ]);
        const marketData = await marketRes.json();
        const alertsData = await alertsRes.json();
        setData(Array.isArray(marketData) ? marketData : []);
        setAlerts(Array.isArray(alertsData) ? alertsData : []);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    const timer = setTimeout(() => fetchData(), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const handleCopilotGenerate = async () => {
    if (!copilotInput.trim()) return;
    setCopilotGenerating(true);
    setCopilotResult('');
    try {
      const res = await fetch('/api/market/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listing: copilotInput }),
      });
      const data = await res.json();
      setCopilotResult(res.ok ? data.result : `⚠ ${data.error || 'Analýza selhala'}`);
    } catch {
      setCopilotResult('⚠ Server neodpovídá.');
    } finally {
      setCopilotGenerating(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 md:p-8 short:p-3.5 max-w-7xl mx-auto space-y-4 sm:space-y-6 md:space-y-10 short:space-y-4">
      
      {/* HEADER & SEARCH */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-[var(--border-color)] pb-3 sm:pb-4 gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5 text-blue-500 dark:text-blue-400 flex-shrink-0" />
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.15em] sm:tracking-[0.2em] uppercase text-[var(--text-main)] whitespace-nowrap flex-shrink-0">
            Profit AI
          </h1>
        </div>
        <div className="relative w-full sm:w-56 md:w-72 lg:w-80 flex-shrink min-w-0">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input 
            type="text" 
            placeholder="Hledat model, kalibr..." 
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 h-8 bg-[var(--bg-card)] border border-[var(--border-color)] text-xs rounded-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)] placeholder-slate-400 transition-colors"
          />
        </div>
      </div>

      {/* AI STRATEGY ALERTS */}
      {alerts.length > 0 && (
        <div>
          <h2 className="text-[10px] font-semibold uppercase tracking-widest text-[var(--text-faint)] mb-4">Aktivní strategie</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 short:grid-cols-3 gap-3 sm:gap-4 lg:gap-6 short:gap-2">
            {alerts.slice(0, 6).map((alert) => (
              <div key={alert.id} className={`p-4 sm:p-5 short:p-3 border rounded-sm transition-colors ${
                alert.type === 'warning' ? 'border-amber-500/30 bg-amber-500/10 dark:border-amber-900/50 dark:bg-amber-950/20' : 
                alert.type === 'opportunity' ? 'border-emerald-500/30 bg-emerald-500/10 dark:border-emerald-900/50 dark:bg-emerald-950/20' : 
                'border-blue-500/30 bg-blue-500/10 dark:border-blue-900/50 dark:bg-blue-950/20'
              }`}>
                <h3 className={`text-xs short:text-[10.5px] font-semibold uppercase tracking-widest mb-2 short:mb-1 ${
                  alert.type === 'warning' ? 'text-amber-600 dark:text-amber-400' : 
                  alert.type === 'opportunity' ? 'text-emerald-600 dark:text-emerald-400' : 
                  'text-blue-600 dark:text-blue-400'
                }`}>{alert.title}</h3>
                <p className="text-[11px] short:text-[10px] leading-relaxed short:leading-snug text-[var(--text-muted)]">{alert.message}</p>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch('/api/market/alerts', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: alert.id }) });
                    if (res.ok) setAlerts(prev => prev.filter(a => a.id !== alert.id));
                  }}
                  className="mt-3 short:mt-2 text-[9.5px] uppercase tracking-widest font-semibold text-[var(--text-faint)] hover:text-[var(--text-main)] transition-colors"
                >
                  Vyřízeno ✓
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SOURCING COPILOT */}
      <div className="border border-blue-500/20 dark:border-blue-900/50 bg-blue-500/5 dark:bg-blue-950/10 p-4 sm:p-6 rounded-sm transition-colors">
        <h2 className="text-[10px] font-semibold uppercase tracking-widest text-blue-600 dark:text-blue-400 mb-4 flex items-center gap-2">
          <svg className="w-4 h-4 text-blue-500" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
          Sourcing Copilot
        </h2>
        <div className="flex flex-col gap-4">
          <textarea 
            rows={3} 
            value={copilotInput}
            onChange={(e) => setCopilotInput(e.target.value)}
            placeholder="Vložte text inzerátu (popis, stav, cena) — odkaz samotný AI neotevře…"
            aria-label="Text inzerátu pro analýzu"
            className="w-full px-4 py-3 bg-[var(--bg-card)] border border-[var(--border-color)] text-xs sm:text-sm focus:outline-none focus:border-blue-500 text-[var(--text-main)] placeholder-[var(--text-faint)] resize-none rounded-sm transition-colors"
          ></textarea>
          <button 
            onClick={handleCopilotGenerate}
            disabled={copilotGenerating || !copilotInput}
            className="self-start h-8 px-3.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[10px] sm:text-[11px] font-medium tracking-[0.15em] uppercase transition-colors rounded-sm shadow-sm flex items-center gap-1.5"
          >
            {copilotGenerating ? 'AI analyzuje...' : 'Vygenerovat Vyjednávací Skript'}
          </button>
          
          {copilotResult && (
            <div className="mt-4 p-4 border-l-2 border-l-blue-500 bg-[var(--bg-card)] border border-[var(--border-color)] text-xs sm:text-sm whitespace-pre-wrap text-[var(--text-main)] rounded-sm">
              {copilotResult}
            </div>
          )}
        </div>
      </div>

      {/* ADVANCED DATA TABLE */}
      <div>
        <h2 className="text-[10px] font-semibold uppercase tracking-widest text-[var(--text-faint)] mb-4">Expertní Tržní Metriky (Part-out, Scarcity, Franken-Risk)</h2>
        <div className="bg-[var(--bg-card)] border border-[var(--border-strong)] overflow-hidden rounded-none shadow-sm">
          <div className="w-full overflow-x-auto no-scrollbar">
            <table className="w-full text-left border-collapse">
            <thead className="border-b border-[var(--border-strong)] bg-[var(--bg-main)]">
              <tr className="text-[9px] uppercase tracking-[0.2em] text-[var(--text-faint)]">
                <th className="px-3 sm:px-6 py-2.5 sm:py-4 font-semibold">Model / Kalibr</th>
                <th className="px-3 sm:px-6 py-2.5 sm:py-4 font-semibold text-right">Zisk ze Servisu (Delta)</th>
                <th className="px-3 sm:px-6 py-2.5 sm:py-4 font-semibold text-right">Part-out (Na díly)</th>
                <th className="px-3 sm:px-6 py-2.5 sm:py-4 font-semibold text-right">Vzácnost dílů</th>
                <th className="px-3 sm:px-6 py-2.5 sm:py-4 font-semibold text-right">Franken-Risk</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-color)]">
              {loading ? (
                <tr><td colSpan={5} className="p-6 sm:p-8 text-[10px] text-center uppercase tracking-widest text-[var(--text-faint)]">Načítám data...</td></tr>
              ) : data.length > 0 ? (
                data.map((item) => {
                  const delta = item.serviced_avg_price && item.unserviced_avg_price 
                    ? item.serviced_avg_price - item.unserviced_avg_price 
                    : null;
                  return (
                  <tr key={item.id} className="hover:bg-[var(--bg-hover)] transition-colors">
                    <td className="px-3 sm:px-6 py-2.5 sm:py-4">
                      <div className="text-[12px] font-medium tracking-wide text-[var(--text-main)]">{item.brand} {item.model}</div>
                      <div className="text-[10px] text-[var(--text-muted)] mt-1">{item.caliber || item.reference}</div>
                    </td>
                    <td className="px-3 sm:px-6 py-2.5 sm:py-4 text-right">
                      {delta ? (
                        <>
                          <div className="text-[13px] font-mono text-emerald-600 dark:text-emerald-400 font-semibold">+{new Intl.NumberFormat('cs-CZ').format(delta)} Kč</div>
                          <div className="text-[9px] text-[var(--text-faint)] mt-1 uppercase tracking-widest font-mono">Opravárenská Prémie</div>
                        </>
                      ) : <span className="text-[var(--text-faint)]">—</span>}
                    </td>
                    <td className="px-3 sm:px-6 py-2.5 sm:py-4 text-right text-[13px] font-mono tracking-tight text-[var(--text-main)]">
                      {item.part_out_value ? `${new Intl.NumberFormat('cs-CZ').format(item.part_out_value)} Kč` : '—'}
                    </td>
                    <td className="px-3 sm:px-6 py-2.5 sm:py-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <span className={`text-[11px] font-medium font-mono ${(item.parts_scarcity_score ?? 0) > 70 ? 'text-amber-600 dark:text-amber-400' : 'text-[var(--text-main)]'}`}>
                          {item.parts_scarcity_score ? `${item.parts_scarcity_score}/100` : '—'}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 sm:px-6 py-2.5 sm:py-4 text-right">
                      <span className={`inline-flex items-center justify-center w-24 py-0.5 text-center text-[9px] font-semibold uppercase tracking-widest rounded-sm border ${
                        (item.franken_risk_score ?? 0) > 7 ? 'border-orange-500/30 text-orange-600 dark:text-orange-400 bg-orange-500/10 dark:bg-orange-950/20' : 
                        (item.franken_risk_score ?? 0) > 4 ? 'border-amber-500/30 text-amber-600 dark:text-amber-400 bg-amber-500/10 dark:bg-amber-950/20' :
                        'border-emerald-500/30 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 dark:bg-emerald-950/20'
                      }`}>
                        {item.franken_risk_score ? `Riziko ${item.franken_risk_score}/10` : '—'}
                      </span>
                    </td>
                  </tr>
                )})
              ) : (
                <tr><td colSpan={5} className="p-6 sm:p-8 text-[10px] text-center uppercase tracking-widest text-[var(--text-faint)]">Žádná expertní data nenalezena.</td></tr>
              )}
            </tbody>
          </table>
          </div>
        </div>
      </div>

    </div>
  );
}
