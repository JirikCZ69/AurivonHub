import { BarChart3 } from 'lucide-react';

export default function AnalyticsPage() {
  return (
    <div className="p-3 sm:p-6 md:p-8 landscape:p-3.5 max-w-5xl mx-auto space-y-4 sm:space-y-6">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--border-color)] pb-3 sm:pb-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400 flex-shrink-0" />
          <h1 className="text-sm sm:text-base md:text-lg font-light tracking-[0.15em] sm:tracking-[0.2em] uppercase text-[var(--text-main)] whitespace-nowrap flex-shrink-0">
            IG Analytika
          </h1>
          <span className="hidden lg:inline-block text-[10px] text-[var(--text-faint)] uppercase tracking-wider font-mono truncate">
            (Plánování postů & IG výkon)
          </span>
        </div>
      </div>
      <div className="flex flex-col items-center justify-center p-16 sm:p-24 border border-[var(--border-color)] bg-[var(--bg-card)]">
        <BarChart3 className="w-12 h-12 text-[var(--text-muted)] mb-6" />
        <h3 className="text-sm uppercase tracking-widest font-semibold text-[var(--text-main)]">Modul Uzamčen</h3>
        <p className="text-[var(--text-faint)] mt-2 text-xs">Vyžaduje napojení na Meta Graph API.</p>
      </div>
    </div>
  );
}
