'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Watch,
  Boxes,
  TrendingUp,
  Radar,
  LogOut,
  Smartphone,
  Video,
  Settings,
  Activity
} from 'lucide-react';
import { InstagramIcon } from '@/components/ui/InstagramIcon';

export function Sidebar() {
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    // Tvrdá navigace: zahodí klientskou cache stránek přihlášeného uživatele.
    window.location.replace(new URL('/login', window.location.origin).toString());
  };

  const links = [
    { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    { name: 'Zakázky', href: '/orders', icon: Watch },
    // Mikrofon stojánku je jen u PC — na telefonu položka nemá smysl.
    { name: 'Timegrapher', href: '/timegrapher', icon: Activity, desktopOnly: true },
    { name: 'Inventář', href: '/inventory', icon: Boxes },
    { name: 'iPhone Drop', href: '/drop', icon: Smartphone, mobileOnly: true },
    { name: 'Studio', href: '/studio', icon: Video, desktopOnly: true },
    { name: 'IG Návrhy', href: '/media', icon: InstagramIcon },
    { name: 'Radar', href: '/radar', icon: Radar },
    { name: 'Profit AI', href: '/market', icon: TrendingUp },
  ];

  return (
    <aside className="w-52 sm:w-56 lg:w-60 rail:w-14 bg-[var(--bg-card)] border-l border-r border-[var(--border-color)] flex flex-col h-full flex-shrink-0 relative select-none">
      {/* Header / Brand */}
      <div className="h-12 sm:h-14 lg:h-16 short:h-12 flex items-center justify-center px-5 sm:px-7 rail:px-0 border-b border-[var(--border-color)] flex-shrink-0">
        {/* Logotyp roztažený přes celou šířku menu — písmena rozložená rovnoměrně na každém displeji */}
        <p className="w-full tracking-[0.16em] flex justify-between text-[13px] sm:text-[14px] lg:text-[15px] font-extralight text-[var(--text-main)] uppercase leading-none rail:hidden">
          {'Aurivon'.split('').map((ch, i) => (
            <span key={i} aria-hidden="true">{ch}</span>
          ))}
          <span className="sr-only">Aurivon</span>
        </p>
        <span className="hidden rail:block w-1.5 h-1.5 rounded-full bg-emerald-500 shadow-[0_0_8px_color-mix(in_srgb,var(--color-emerald-500)_50%,transparent)]" />
      </div>

      {/* Navigation Links - Vertically Centered on Mobile, Aligned from Top on PC */}
      <nav aria-label="Hlavní navigace" className="flex-1 overflow-y-auto no-scrollbar flex flex-col justify-center lg:justify-start gap-1 sm:gap-1.5 lg:gap-2 rail:gap-0.5 py-1.5 sm:py-2.5 lg:py-4 rail:py-1 px-2 sm:px-3 rail:px-1.5">
        {links.map((link) => {
          const Icon = link.icon;
          const isActive = pathname === link.href || (link.href !== '/dashboard' && pathname?.startsWith(link.href + '/'));
          
          return (
            <Link
              key={link.name}
              href={link.href}
              prefetch={false}
              title={link.name}
              aria-label={link.name}
              aria-current={isActive ? 'page' : undefined}
              className={`flex items-center gap-2.5 sm:gap-3 px-2.5 sm:px-3.5 py-1.5 sm:py-2 lg:py-2.5 rail:justify-center rail:px-0 rail:py-0 rail:min-h-[2.4rem] text-[10px] sm:text-[10.5px] lg:text-[11px] tracking-[0.14em] uppercase rounded-sm transition-colors touch-manipulation ${
                link.mobileOnly ? 'lg:hidden' : link.desktopOnly ? 'max-lg:hidden' : ''
              } ${
                isActive 
                  ? "border border-blue-500/40 bg-blue-600/10 text-blue-400 font-semibold" 
                  : "border-0 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-main)]"
              }`}
            >
              <Icon className={`w-3.5 h-3.5 rail:w-4 rail:h-4 flex-shrink-0 ${isActive ? "text-blue-400" : "text-[var(--text-muted)]"}`} aria-hidden />
              <span className="truncate whitespace-nowrap rail:hidden">{link.name}</span>
            </Link>
          );
        })}
      </nav>

      {/* Footer / Settings & Logout */}
      <div className="p-2 sm:p-2.5 lg:p-3 rail:p-1.5 border-t border-[var(--border-color)] flex-shrink-0 space-y-0.5">
        <Link
          href="/settings"
          prefetch={false}
          title="Nastavení"
          aria-label="Nastavení"
          className={`flex items-center gap-2 sm:gap-2.5 px-2.5 sm:px-3 py-1 sm:py-1.5 rail:justify-center rail:px-0 rail:py-0 rail:min-h-[2.4rem] text-[9.5px] sm:text-[10px] tracking-widest uppercase transition-colors ${
            pathname === '/settings' ? 'text-blue-400 font-semibold' : 'text-[var(--text-faint)] hover:text-[var(--text-main)]'
          }`}
        >
          <Settings className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="whitespace-nowrap rail:hidden">Nastavení</span>
        </Link>
        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          title="Odhlásit se"
          aria-label="Odhlásit se"
          className="w-full flex items-center gap-2 sm:gap-2.5 px-2.5 sm:px-3 py-1 sm:py-1.5 rail:justify-center rail:px-0 rail:py-0 rail:min-h-[2.4rem] text-[9.5px] sm:text-[10px] tracking-widest uppercase text-[var(--text-faint)] hover:text-red-400 transition-colors disabled:opacity-50"
        >
          <LogOut className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="whitespace-nowrap rail:hidden">{loggingOut ? 'Odhlašuji…' : 'Odhlásit se'}</span>
        </button>
      </div>
    </aside>
  );
}
