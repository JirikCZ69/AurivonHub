import Link from 'next/link';
import { Watch, ArrowLeft, LayoutDashboard } from 'lucide-react';

export default function NotFound() {
  return (
    <div className="fixed inset-0 w-full h-full bg-[var(--bg-main)] flex items-center justify-center p-6 text-[var(--text-main)] transition-colors select-none">
      <div className="max-w-md w-full bg-[var(--bg-card)] border border-[var(--border-color)] p-8 text-center space-y-6 shadow-sm">
        <div className="w-12 h-12 mx-auto rounded-full bg-blue-500/10 border border-blue-500/30 flex items-center justify-center text-blue-500 dark:text-blue-400">
          <Watch className="w-6 h-6 stroke-[1.5]" />
        </div>

        <div className="space-y-2">
          <span className="text-[10px] uppercase font-mono tracking-[0.25em] text-[var(--text-faint)]">
            Chyba 404 • Kalibr nenalezen
          </span>
          <h1 className="text-xl font-light tracking-[0.18em] uppercase text-[var(--text-main)]">
            Požadovaná stránka neexistuje
          </h1>
          <p className="text-xs text-[var(--text-muted)] font-mono leading-relaxed pt-1">
            Zadaná adresa nebo identifikační číslo zakázky nebylo v ateliérové databázi nalezeno.
          </p>
        </div>

        <div className="flex items-center justify-center gap-3 pt-2">
          <Link
            href="/orders"
            className="h-9 px-4 bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium tracking-[0.14em] uppercase transition-colors rounded-sm flex items-center gap-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Zakázky</span>
          </Link>
          <Link
            href="/dashboard"
            className="h-9 px-4 bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] border border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] text-[11px] font-medium tracking-[0.14em] uppercase transition-colors rounded-sm flex items-center gap-2"
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>Dashboard</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
