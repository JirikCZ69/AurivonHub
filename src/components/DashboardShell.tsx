'use client';

import React from 'react';
import { Sidebar } from '@/components/Sidebar';
import { TopNav } from '@/components/TopNav';

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 w-full h-full bg-white dark:bg-[#080c18] overflow-hidden flex flex-row select-none sm:select-auto transition-colors duration-200">
      {/* Physical Left Bezel Frame - Pushes content away from phone notch/edges ONLY on mobile landscape touch devices (100% hidden on Desktop PC) */}
      <div 
        className="mobile-bezel-frame hidden max-h-[500px]:landscape:block lg:hidden flex-shrink-0 bg-white dark:bg-[#080c18] border-r border-[var(--border-color)] z-30 relative transition-colors duration-200"
        style={{
          width: 'max(2.5rem, env(safe-area-inset-left, 2.5rem))',
        }}
        aria-hidden="true"
      >
        {/* Subtle horizontal header line extension aligned precisely with the header border */}
        <div 
          className="absolute right-0 h-[1px] w-12 bg-gradient-to-l from-[var(--border-color)] to-transparent pointer-events-none"
          style={{ top: 'calc(4rem - 1px)' }}
        />
      </div>

      {/* Main Center Stage (PC Workstation layout) */}
      <div className="flex-1 flex flex-row h-full min-w-0 overflow-hidden relative bg-[var(--bg-main)]">
        {/* Sidebar - Authentic PC workstation layout (240px rigid, full titles) */}
        <Sidebar />

        {/* Workspace Column */}
        <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden relative">
          <TopNav />

          {/* Scrollable Stage (100% clean, zero slidebars) */}
          <main className="flex-1 w-full h-full overflow-y-auto overflow-x-hidden no-scrollbar bg-[var(--bg-main)] touch-pan-y overscroll-contain">
            {children}
          </main>
        </div>
      </div>

      {/* Physical Right Bezel Frame - Keeps content away from right curved edges ONLY on mobile landscape touch devices (100% hidden on Desktop PC) */}
      <div 
        className="mobile-bezel-frame hidden max-h-[500px]:landscape:block lg:hidden flex-shrink-0 bg-white dark:bg-[#080c18] border-l border-[var(--border-color)] z-30 relative transition-colors duration-200"
        style={{
          width: 'max(2.5rem, env(safe-area-inset-right, 2.5rem))',
        }}
        aria-hidden="true"
      >
        {/* Subtle horizontal header line extension aligned precisely with the header border */}
        <div 
          className="absolute left-0 h-[1px] w-12 bg-gradient-to-r from-[var(--border-color)] to-transparent pointer-events-none"
          style={{ top: 'calc(4rem - 1px)' }}
        />
      </div>
    </div>
  );
}
