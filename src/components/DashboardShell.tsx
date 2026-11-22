'use client';

import React from 'react';
import { Sidebar } from '@/components/Sidebar';
import { TopNav } from '@/components/TopNav';
import { PublishAlerts } from '@/components/PublishAlerts';

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <div 
      className="fixed inset-0 w-full h-full bg-[var(--bg-main)] overflow-hidden flex flex-row select-none sm:select-auto transition-colors duration-200"
      style={{
        paddingLeft: 'var(--sal)',
        paddingRight: 'var(--sar)',
      }}
    >
      {/* Main Center Stage */}
      <div className="flex-1 flex flex-row h-full min-w-0 overflow-hidden relative bg-[var(--bg-main)]">
        {/* Sidebar - Authentic PC workstation layout */}
        <Sidebar />

        {/* Workspace Column */}
        <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden relative">
          <TopNav />
          <PublishAlerts />

          {/* Scrollable Stage */}
          <main className="flex-1 w-full h-full overflow-y-auto overflow-x-hidden no-scrollbar bg-[var(--bg-main)] touch-pan-y overscroll-contain">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
