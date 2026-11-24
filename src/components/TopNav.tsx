'use client';

import { useState, useEffect, useSyncExternalStore } from 'react';
import { User, Sun, Moon, Server, Database, Activity, ExternalLink, Sparkles } from 'lucide-react';
import { InstagramIcon } from '@/components/ui/InstagramIcon';

type ServiceState = { ok: boolean; detail?: string };
type SystemStatus = Record<'database' | 'pcAgent' | 'gemini' | 'instagram' | 'ebay', ServiceState>;

const SERVICES = [
  { key: 'database', label: 'Databáze SQLite', Icon: Database },
  { key: 'pcAgent', label: 'PC Agent (port 8301)', Icon: Activity },
  { key: 'gemini', label: 'Gemini AI', Icon: Sparkles },
  { key: 'instagram', label: 'Instagram (Meta API)', Icon: InstagramIcon },
  { key: 'ebay', label: 'eBay API', Icon: ExternalLink },
] as const;

function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
}

export function TopNav() {
  // Server zná jen tmavý výchozí motiv; skutečný se přečte z <html> až v prohlížeči (bez chyby hydratace).
  const isDark = useSyncExternalStore(subscribeTheme, () => document.documentElement.classList.contains('dark'), () => true);
  const [isSystemOpen, setIsSystemOpen] = useState(false);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [failed, setFailed] = useState(false);

  // Stav se načítá až při otevření panelu — ne při každém přechodu mezi stránkami.
  useEffect(() => {
    if (!isSystemOpen) return;
    let alive = true;
    fetch('/api/system/status', { cache: 'no-store' })
      .then(res => (res.ok ? res.json() : null))
      .then(d => { if (alive) { if (d) setStatus(d); setFailed(!d); } })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [isSystemOpen]);

  useEffect(() => {
    if (!isSystemOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setIsSystemOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isSystemOpen]);

  const toggleTheme = () => {
    const next = !isDark;
    if (next) {
      document.documentElement.classList.add('dark');
      localStorage.theme = 'dark';
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.theme = 'light';
    }
  };

  return (
    <header 
      className="app-topnav h-12 sm:h-14 lg:h-16 short:h-12 flex items-center justify-between border-b border-[var(--border-color)] bg-[var(--bg-main)] z-20 flex-shrink-0 px-4 sm:px-6 md:px-8 short:px-3.5 relative min-w-0"
    >
      <div aria-hidden="true" />

      <div className="flex items-center gap-2 sm:gap-4">
        
        {/* SYSTÉM INFO DROPDOWN */}
        <div className="relative">
          <button 
            onClick={() => setIsSystemOpen(!isSystemOpen)}
            aria-expanded={isSystemOpen}
            aria-label="Stav služeb"
            className={`flex items-center gap-1.5 px-2.5 h-7 sm:h-8 transition-colors border rounded-sm ${
              isSystemOpen 
                ? 'bg-blue-600/10 border-blue-500/50 text-blue-500' 
                : 'bg-[var(--bg-card)] border-[var(--border-strong)] text-[var(--text-faint)] hover:text-[var(--text-main)] hover:border-[var(--text-muted)]'
            }`}
          >
            <Activity className={`w-3.5 h-3.5 ${isSystemOpen ? 'text-blue-500' : 'text-[var(--text-faint)]'}`} />
            <span className="text-[9px] sm:text-[10px] uppercase tracking-widest font-semibold hidden md:inline">
              Systém
            </span>
          </button>

          {isSystemOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-64 sm:w-72 bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-2xl z-50 animate-in fade-in zoom-in-95 duration-100">
              <div className="p-2.5 border-b border-[var(--border-color)] bg-[var(--bg-main)] flex items-center gap-2">
                <Server className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <h3 className="text-[9px] font-semibold tracking-widest uppercase text-[var(--text-main)]">Stav služeb</h3>
              </div>
              <div className="p-1.5 space-y-1">
                {SERVICES.map(({ key, label, Icon }) => {
                  const st = status?.[key];
                  return (
                    <div key={key} className="flex items-center justify-between gap-2 p-1.5 hover:bg-[var(--bg-hover)] transition-colors" title={st?.detail || undefined}>
                      <div className="flex items-center gap-2 text-[10px] sm:text-[11px] text-[var(--text-main)] font-medium min-w-0">
                        <Icon className="w-3 h-3 text-[var(--text-faint)] flex-shrink-0" aria-hidden /> <span className="truncate">{label}</span>
                      </div>
                      <span className={`text-[8px] uppercase tracking-widest px-1.5 py-0.5 border flex-shrink-0 ${
                        !st ? 'text-[var(--text-faint)] border-[var(--border-color)]'
                          : st.ok ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                          : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20'
                      }`}>
                        {!st ? (failed ? '?' : '…') : st.ok ? 'OK' : key === 'ebay' ? 'Ručně' : 'Nenapojeno'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* TÉMA VZHLEDU */}
        <button 
          onClick={toggleTheme}
          className="flex items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-faint)] hover:text-[var(--text-main)] hover:border-[var(--text-muted)] transition-colors rounded-sm w-7 h-7 sm:w-8 sm:h-8"
          aria-label={isDark ? 'Přepnout na světlý režim' : 'Přepnout na tmavý režim'}
          title={isDark ? "Přepnout na světlý režim" : "Přepnout na tmavý režim"}
        >
          {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>

        {/* USER */}
        <div className="flex items-center gap-1.5 px-2 sm:px-3 h-7 sm:h-8 border border-[var(--border-strong)] bg-[var(--bg-card)] transition-colors rounded-sm">
          <User className="w-3.5 h-3.5 text-[var(--text-faint)]" />
          <span className="text-[9px] sm:text-[10px] uppercase tracking-widest font-semibold text-[var(--text-faint)]">
            Admin
          </span>
        </div>
      </div>
      
      {/* BACKGROUND OVERLAY PRO ZAVŘENÍ DROPDOWNU */}
      {isSystemOpen && (
        <div className="fixed inset-0 z-40" onClick={() => setIsSystemOpen(false)} />
      )}
    </header>
  );
}
