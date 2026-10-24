'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { 
  LayoutDashboard, 
  Watch, 
  Boxes, 
  TrendingUp, 
  LogOut, 
  Film, 
  Smartphone,
  Video
} from 'lucide-react';

export function Sidebar() {
  const pathname = usePathname();

  const links = [
    { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    { name: 'Zakázky', href: '/orders', icon: Watch },
    { name: 'Inventář', href: '/inventory', icon: Boxes },
    { name: 'iPhone Drop', href: '/drop', icon: Smartphone, mobileOnly: true },
    { name: 'Studio & Reels', href: '/studio', icon: Video },
    { name: 'IG Návrhy', href: '/media', icon: Film },
    { name: 'Profit AI', href: '/market', icon: TrendingUp },
  ];

  return (
    <aside className="w-52 sm:w-56 lg:w-60 bg-[var(--bg-card)] border-r border-[var(--border-color)] flex flex-col h-full flex-shrink-0 relative select-none">
      {/* Header / Brand */}
      <div className="h-12 sm:h-14 lg:h-16 flex items-center justify-between px-4 sm:px-6 border-b border-[var(--border-color)] flex-shrink-0">
        <h1 className="text-[12px] sm:text-[13px] font-light tracking-[0.25em] sm:tracking-[0.3em] text-[var(--text-main)] uppercase chromatic">
          Aurivon
        </h1>
        <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
      </div>

      {/* Navigation Links - Vertically Centered on Mobile, Aligned from Top on PC */}
      <nav className="flex-1 overflow-y-auto no-scrollbar flex flex-col justify-center lg:justify-start gap-1 sm:gap-1.5 lg:gap-2 py-1.5 sm:py-2.5 lg:py-4 px-2 sm:px-3">
        {links.map((link) => {
          const Icon = link.icon;
          const isActive = pathname === link.href || (link.href !== '/dashboard' && pathname?.startsWith(link.href + '/'));
          
          return (
            <Link
              key={link.name}
              href={link.href}
              title={link.name}
              className={`flex items-center gap-2.5 sm:gap-3 px-2.5 sm:px-3.5 py-1.5 sm:py-2 lg:py-2.5 text-[10px] sm:text-[10.5px] lg:text-[11px] tracking-[0.14em] uppercase rounded-sm transition-colors touch-manipulation ${
                link.mobileOnly ? 'lg:hidden' : ''
              } ${
                isActive 
                  ? "border border-blue-500/40 bg-blue-600/10 text-blue-400 font-semibold chromatic" 
                  : "border-0 text-[var(--text-faint)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-main)]"
              }`}
            >
              <Icon className={`w-3.5 h-3.5 flex-shrink-0 ${isActive ? "text-blue-400" : "text-[var(--text-muted)]"}`} />
              <span className="truncate whitespace-nowrap">{link.name}</span>
            </Link>
          );
        })}
      </nav>

      {/* Footer / Logout */}
      <div className="p-2 sm:p-2.5 lg:p-3 border-t border-[var(--border-color)] flex-shrink-0">
        <Link
          href="/"
          title="Odhlásit se"
          className="flex items-center gap-2 sm:gap-2.5 px-2.5 sm:px-3 py-1 sm:py-1.5 text-[9.5px] sm:text-[10px] tracking-widest uppercase text-[var(--text-faint)] hover:text-red-400 transition-colors"
        >
          <LogOut className="w-3.5 h-3.5 flex-shrink-0" />
          <span className="whitespace-nowrap">Odhlásit se</span>
        </Link>
      </div>
    </aside>
  );
}
