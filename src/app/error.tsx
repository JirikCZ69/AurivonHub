'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, RotateCcw, Home } from 'lucide-react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled Atelier Error:', error);
  }, [error]);

  return (
    <div className="fixed inset-0 w-full h-full bg-[var(--bg-main)] flex items-center justify-center p-6 text-[var(--text-main)] transition-colors select-none">
      <div className="max-w-md w-full bg-[var(--bg-card)] border border-red-500/30 p-8 text-center space-y-6 shadow-sm">
        <div className="w-12 h-12 mx-auto rounded-full bg-red-500/10 border border-red-500/30 flex items-center justify-center text-red-500">
          <AlertTriangle className="w-6 h-6 stroke-[1.5]" />
        </div>

        <div className="space-y-2">
          <span className="text-[10px] uppercase font-mono tracking-[0.25em] text-red-400">
            Systémová chyba • Diagnostika
          </span>
          <h1 className="text-xl font-light tracking-[0.18em] uppercase text-[var(--text-main)]">
            Operace byla přerušena
          </h1>
          <p className="text-xs text-[var(--text-muted)] font-mono leading-relaxed pt-1 break-words">
            {error.message || 'Došlo k neočekávané výjimce při zpracování požadavku.'}
          </p>
        </div>

        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => reset()}
            className="h-9 px-4 bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-medium tracking-[0.14em] uppercase transition-colors rounded-sm flex items-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Zkusit znovu</span>
          </button>
          <Link
            href="/orders"
            className="h-9 px-4 bg-[var(--bg-main)] hover:bg-[var(--bg-hover)] border border-[var(--border-color)] text-[var(--text-muted)] hover:text-[var(--text-main)] text-[11px] font-medium tracking-[0.14em] uppercase transition-colors rounded-sm flex items-center gap-2"
          >
            <Home className="w-3.5 h-3.5" />
            <span>Zakázky</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
