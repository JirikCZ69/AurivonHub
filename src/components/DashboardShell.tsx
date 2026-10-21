'use client';

import React from 'react';
import { Sidebar } from '@/components/Sidebar';
import { TopNav } from '@/components/TopNav';

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 w-full h-full bg-white dark:bg-[#080c18] overflow-hidden flex flex-row select-none sm:select-auto transition-colors duration-200">
      {/* Hidden SVG Filter Definition for Fullscreen 3-Way Chromatic Aberration */}
      <svg className="fixed top-0 left-0 w-0 h-0 pointer-events-none opacity-0 -z-50" aria-hidden="true">
        <defs>
          <filter id="chromatic-tri" x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
            {/* 1. Red channel: shifted top-left (-0.6px, -0.35px) */}
            <feColorMatrix in="SourceGraphic" type="matrix"
              values="1 0 0 0 0
                      0 0 0 0 0
                      0 0 0 0 0
                      0 0 0 1 0" result="red" />
            <feOffset in="red" dx="-0.6" dy="-0.35" result="red-shifted" />

            {/* 2. Green channel: shifted top-right (+0.6px, -0.35px) */}
            <feColorMatrix in="SourceGraphic" type="matrix"
              values="0 0 0 0 0
                      0 1 0 0 0
                      0 0 0 0 0
                      0 0 0 1 0" result="green" />
            <feOffset in="green" dx="0.6" dy="-0.35" result="green-shifted" />

            {/* 3. Blue channel: shifted bottom-center (0px, +0.55px) */}
            <feColorMatrix in="SourceGraphic" type="matrix"
              values="0 0 0 0 0
                      0 0 0 0 0
                      0 0 1 0 0
                      0 0 0 1 0" result="blue" />
            <feOffset in="blue" dx="0" dy="0.55" result="blue-shifted" />

            {/* 4. Blend Red + Green -> Yellow */}
            <feBlend in="red-shifted" in2="green-shifted" mode="screen" result="rg" />
            {/* 5. Blend Yellow + Blue -> Tri-Chromatic Aberration */}
            <feBlend in="rg" in2="blue-shifted" mode="screen" result="final" />
          </filter>
        </defs>
      </svg>

      {/* Physical Left Bezel Frame - Pushes content away from phone notch/edges on mobile (clean, neutral, no colored border lines) */}
      <div 
        className="flex-shrink-0 bg-white dark:bg-[#080c18] border-r border-[var(--border-color)] lg:hidden z-30 relative transition-colors duration-200"
        style={{
          width: 'max(2.5rem, env(safe-area-inset-left, 2.5rem))',
        }}
        aria-hidden="true"
      >
        {/* Subtle horizontal header line extension aligned precisely with the header border */}
        <div 
          className="absolute right-0 h-[1px] w-12 bg-gradient-to-l from-[var(--border-color)] to-transparent pointer-events-none top-12 sm:top-14 lg:top-16 -mt-[1px]"
        />
      </div>

      {/* Main Center Stage (Fullscreen 3-Way Chromatic Aberration applied) */}
      <div className="flex-1 flex flex-row h-full min-w-0 overflow-hidden relative bg-[var(--bg-main)] chromatic-viewport">
        {/* Sidebar - Authentic PC workstation layout */}
        <Sidebar />

        {/* Workspace Column */}
        <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden relative">
          <TopNav />

          {/* Scrollable Stage */}
          <main className="flex-1 w-full h-full overflow-y-auto overflow-x-hidden no-scrollbar bg-[var(--bg-main)] touch-pan-y overscroll-contain">
            {children}
          </main>
        </div>
      </div>

      {/* Physical Right Bezel Frame - Keeps content away from right curved edges on mobile (clean, neutral, no colored border lines) */}
      <div 
        className="flex-shrink-0 bg-white dark:bg-[#080c18] border-l border-[var(--border-color)] lg:hidden z-30 relative transition-colors duration-200"
        style={{
          width: 'max(2.5rem, env(safe-area-inset-right, 2.5rem))',
        }}
        aria-hidden="true"
      >
        {/* Subtle horizontal header line extension aligned precisely with the header border */}
        <div 
          className="absolute left-0 h-[1px] w-12 bg-gradient-to-r from-[var(--border-color)] to-transparent pointer-events-none top-12 sm:top-14 lg:top-16 -mt-[1px]"
        />
      </div>
    </div>
  );
}
