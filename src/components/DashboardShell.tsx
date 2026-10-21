'use client';

import React from 'react';
import { Sidebar } from '@/components/Sidebar';
import { TopNav } from '@/components/TopNav';

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 w-full h-full bg-white dark:bg-[#080c18] overflow-hidden flex flex-row select-none sm:select-auto transition-colors duration-200">
      {/* SVG Filter Definition for Fullscreen 3-Way Chromatic Aberration (360° / 120° / 240°) */}
      <svg className="absolute w-px h-px -left-[9999px] pointer-events-none overflow-hidden" aria-hidden="true">
        <defs>
          <filter id="chromatic-tri" x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
            {/* 1. Red channel: shifted to 360° / 0° (Straight UP: dx: 0, dy: -0.85) */}
            <feColorMatrix in="SourceGraphic" type="matrix"
              values="1 0 0 0 0
                      0 0 0 0 0
                      0 0 0 0 0
                      0 0 0 1 0" result="red" />
            <feOffset in="red" dx="0" dy="-0.85" result="red-shifted" />

            {/* 2. Green channel: shifted to 120° (Down-Right: dx: +0.74, dy: +0.43) */}
            <feColorMatrix in="SourceGraphic" type="matrix"
              values="0 0 0 0 0
                      0 1 0 0 0
                      0 0 0 0 0
                      0 0 0 1 0" result="green" />
            <feOffset in="green" dx="0.74" dy="0.43" result="green-shifted" />

            {/* 3. Blue channel: shifted to 240° (Down-Left: dx: -0.74, dy: +0.43) */}
            <feColorMatrix in="SourceGraphic" type="matrix"
              values="0 0 0 0 0
                      0 0 0 0 0
                      0 0 1 0 0
                      0 0 0 1 0" result="blue" />
            <feOffset in="blue" dx="-0.74" dy="0.43" result="blue-shifted" />

            {/* 4. Blend Red + Green -> Yellow */}
            <feBlend in="red-shifted" in2="green-shifted" mode="screen" result="rg" />
            {/* 5. Blend Yellow + Blue -> Full 3-Way Spectrum */}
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
