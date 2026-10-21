'use client';

import { useState, useEffect } from 'react';
import { User, Sun, Moon, Server, Database, Activity, ExternalLink } from 'lucide-react';

export function TopNav() {
  const [isDark, setIsDark] = useState(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark');
    }
    return true;
  });
  const [isSystemOpen, setIsSystemOpen] = useState(false);
  const [agentOnline, setAgentOnline] = useState<boolean | null>(null);

  useEffect(() => {
    fetch('/api/agent/status')
      .then(res => res.json())
      .then(d => setAgentOnline(!!d.online))
      .catch(() => setAgentOnline(false));
  }, []);

  const toggleTheme = () => {
    const next = !isDark;
    if (next) {
      document.documentElement.classList.add('dark');
      localStorage.theme = 'dark';
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.theme = 'light';
    }
    setIsDark(next);
  };

  return (
    <header 
      className="app-topnav h-12 sm:h-14 lg:h-16 flex items-center justify-between border-b border-[var(--border-color)] bg-[var(--bg-main)] z-20 flex-shrink-0 px-4 sm:px-6 md:px-8 max-h-[500px]:px-3.5 relative min-w-0"
    >
      <div className="flex items-center gap-2">
        <h2 className="text-[10px] sm:text-[11px] font-semibold tracking-widest text-[var(--text-muted)] uppercase chromatic">
          Aurivon Hub
        </h2>
      </div>

      <div className="flex items-center gap-2 sm:gap-4">
        
        {/* SYSTÉM INFO DROPDOWN */}
        <div className="relative">
          <button 
            onClick={() => setIsSystemOpen(!isSystemOpen)}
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
                <h3 className="text-[9px] font-semibold tracking-widest uppercase text-[var(--text-main)]">Stav Služeb</h3>
              </div>
              <div className="p-1.5 space-y-1">
                <div className="flex items-center justify-between p-1.5 hover:bg-[var(--bg-hover)] transition-colors">
                  <div className="flex items-center gap-2 text-[10px] sm:text-[11px] text-[var(--text-main)] font-medium">
                    <Database className="w-3 h-3 text-[var(--text-faint)]" /> Databáze SQLite
                  </div>
                  <span className="text-[8px] uppercase tracking-widest bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-1.5 py-0.5 border border-emerald-500/20">Online</span>
                </div>
                <div className="flex items-center justify-between p-1.5 hover:bg-[var(--bg-hover)] transition-colors">
                  <div className="flex items-center gap-2 text-[10px] sm:text-[11px] text-[var(--text-main)] font-medium">
                    <Activity className="w-3 h-3 text-[var(--text-faint)]" /> Windows Agent
                  </div>
                  <span className={`text-[8px] uppercase tracking-widest px-1.5 py-0.5 border ${
                    agentOnline 
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20' 
                      : 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20'
                  }`}>
                    {agentOnline === null ? '...' : agentOnline ? 'Online' : 'Odpojeno'}
                  </span>
                </div>
                <div className="flex items-center justify-between p-1.5 hover:bg-[var(--bg-hover)] transition-colors">
                  <div className="flex items-center gap-2 text-[10px] sm:text-[11px] text-[var(--text-main)] font-medium">
                    <ExternalLink className="w-3 h-3 text-[var(--text-faint)]" /> eBay API
                  </div>
                  <span className="text-[8px] uppercase tracking-widest bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-1.5 py-0.5 border border-emerald-500/20">Keys OK</span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* TÉMA VZHLEDU */}
        <button 
          onClick={toggleTheme}
          className="flex items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--text-faint)] hover:text-[var(--text-main)] hover:border-[var(--text-muted)] transition-colors rounded-sm w-7 h-7 sm:w-8 sm:h-8"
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
