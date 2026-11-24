'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Smartphone } from 'lucide-react';

export function OrientationGuard() {
  const pathname = usePathname();
  const [isPortrait, setIsPortrait] = useState(false);

  useEffect(() => {
    // Attempt standard Screen Orientation API lock
    try {
      if (typeof window !== 'undefined' && 'screen' in window && screen.orientation && 'lock' in screen.orientation) {
        (screen.orientation as ScreenOrientation & { lock: (o: string) => Promise<void> }).lock('landscape').catch(() => {});
      }
    } catch { /* lock není podporován (iOS Safari) */ }

    const checkOrientation = () => {
      // Check if mobile/tablet screen AND in portrait
      // Jen telefon a tablet; úzké okno na počítači se nezakrývá.
      const isMobile = window.matchMedia('(pointer: coarse)').matches && (window.innerWidth <= 900 || window.innerHeight <= 900);
      const portrait = window.matchMedia('(orientation: portrait)').matches;
      setIsPortrait(isMobile && portrait);
    };

    checkOrientation();
    window.addEventListener('resize', checkOrientation);
    window.addEventListener('orientationchange', checkOrientation);

    return () => {
      window.removeEventListener('resize', checkOrientation);
      window.removeEventListener('orientationchange', checkOrientation);
    };
  }, []);

  // Do not block customer tracking portal
  if (pathname?.startsWith('/track')) return null;

  if (!isPortrait) return null;

  return (
    <div role="alert" className="dark fixed inset-0 z-[999999] bg-[#070b14] text-white flex flex-col items-center justify-center p-6 text-center select-none animate-in fade-in duration-300">
      <div className="relative mb-6">
        <div className="w-16 h-16 rounded-full border border-blue-500/30 flex items-center justify-center animate-pulse bg-blue-500/10">
          <Smartphone className="w-8 h-8 text-blue-400 animate-bounce" style={{ transform: 'rotate(90deg)' }} />
        </div>
      </div>

      <div className="space-y-2 max-w-xs">
        <div className="text-[10px] uppercase font-mono tracking-[0.25em] text-blue-400 font-semibold">
          Aurivon Haute Horlogerie
        </div>
        <h2 className="text-base font-light tracking-[0.15em] uppercase text-white">
          Otočte telefon na šířku
        </h2>
        <p className="text-xs text-slate-400 leading-relaxed font-light">
          Hub je na telefonu připravený pro práci na šířku.
        </p>
      </div>

      <div className="mt-8 flex items-center gap-2 px-3 py-1.5 border border-[var(--border-strong)] bg-[#0d1322] text-[9px] uppercase tracking-widest text-slate-400 font-mono">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
        <span>Jen na šířku</span>
      </div>
    </div>
  );
}
