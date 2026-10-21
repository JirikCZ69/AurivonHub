'use client';

import React from 'react';
import { Sidebar } from '@/components/Sidebar';
import { TopNav } from '@/components/TopNav';

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 w-full h-full bg-white dark:bg-[#080c18] overflow-hidden flex flex-row select-none sm:select-auto transition-colors duration-200">
      {/* Sidebar - Authentic PC workstation layout */}
      <Sidebar />

      {/* Workspace Column - Clean edge-to-edge layout without unwanted side bezel frames */}
      <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden relative bg-[var(--bg-main)]">
        <TopNav />

        {/* Scrollable Stage */}
        <main className="flex-1 w-full h-full overflow-y-auto overflow-x-hidden no-scrollbar bg-[var(--bg-main)] touch-pan-y overscroll-contain">
          {children}
        </main>
      </div>
    </div>
  );
}
