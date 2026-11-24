'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

/**
 * iOS / Safari PWA shield & Instant Luminous Touch Feedback.
 * - Prevents unwanted sheet pulls / rubber-banding while protecting interactive button taps.
 * - Dispatches instant luminous atelier aura on touch/pointer down without altering button geometry or scale.
 * - Eliminates dropped taps by keeping event handling uncancelled on interactive elements.
 */
export function IOSPwaShield() {
  const pathname = usePathname();

  useEffect(() => {
    // CRITICAL: Never intercept touch events on public customer tracking pages
    if (pathname?.startsWith('/track')) {
      return;
    }

    let touchStartY = 0;
    let touchStartX = 0;

    // Enable WebKit :active pseudo-class globally
    const enableActive = () => {};
    document.documentElement.addEventListener('touchstart', enableActive, { passive: true });

    // Tactile fancy touch pulse on phone / touch tap (smooth fade out while state changes)
    const handlePointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;

      const target = (e.target as HTMLElement | null)?.closest(
        'button, a, [role="button"], .clickable, [data-clickable]'
      ) as HTMLElement | null;
      if (!target) return;

      // Trigger fancy smooth fade-out animation that lingers gracefully during state transitions
      target.classList.remove('tap-fancy-effect');
      void target.offsetWidth; // trigger reflow for smooth consecutive taps
      target.classList.add('tap-fancy-effect');

      setTimeout(() => {
        target.classList.remove('tap-fancy-effect');
      }, 620);
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        touchStartY = e.touches[0].clientY;
        touchStartX = e.touches[0].clientX;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;

      const target = e.target as HTMLElement | null;

      // CRITICAL: Never preventDefault if touching interactive controls (buttons, links, inputs, selects)
      // Calling preventDefault on touchmove of buttons cancels the upcoming 'click' event in WebKit/iOS Safari!
      if (target?.closest('button, a, input, select, textarea, [role="button"], label, .clickable')) {
        return;
      }

      const currentY = e.touches[0].clientY;
      const currentX = e.touches[0].clientX;
      const deltaY = currentY - touchStartY;
      const deltaX = Math.abs(currentX - touchStartX);

      // 1. Prevent top edge swipe down (which triggers the iOS Safari sheet)
      if (touchStartY < 45 && deltaY > 0) {
        if (e.cancelable) e.preventDefault();
        return;
      }

      // 2. Prevent pull-down when at the very top of scrollable container
      const scrollable = target?.closest('.overflow-y-auto') as HTMLElement | null;

      if (scrollable) {
        // If pulling down while already at top
        if (scrollable.scrollTop <= 0 && deltaY > 0) {
          if (e.cancelable) e.preventDefault();
          return;
        }
        // If pulling up while already at bottom
        const maxScroll = scrollable.scrollHeight - scrollable.clientHeight;
        if (scrollable.scrollTop >= maxScroll - 1 && deltaY < 0) {
          if (e.cancelable) e.preventDefault();
          return;
        }
      } else {
        // If touching non-scrollable background area, prevent dragging the window (with reasonable threshold)
        if (Math.abs(deltaY) > 12 || deltaX > 12) {
          if (e.cancelable) e.preventDefault();
        }
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: false });

    return () => {
      document.documentElement.removeEventListener('touchstart', enableActive);
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
    };
  }, [pathname]);

  return null;
}
