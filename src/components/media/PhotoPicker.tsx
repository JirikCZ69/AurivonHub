'use client';

import React from 'react';
import { Check } from 'lucide-react';
import { isCarouselPhoto } from '@/lib/carouselPhoto';

export interface PickerPhoto {
  id: number;
  url_cesta: string;
}

/** Výběr z kandidati_json karuselu ({ photoIds }); bez výběru null. */
export function selectionFromJson(json: string | null | undefined): number[] | null {
  try {
    const ids = json ? JSON.parse(json)?.photoIds : null;
    return Array.isArray(ids) ? ids.filter((n: unknown): n is number => Number.isInteger(n)) : null;
  } catch {
    return null;
  }
}

/**
 * Výběr fotek do karuselu: ťuknutím se fotka přidá na konec (číslo = pořadí v postu),
 * dalším ťuknutím se odebere. Náhled je ořezaný na 4:5 stejně jako výsledný post.
 */
export function PhotoPicker({
  photos, selected, onChange, max = 10, disabled = false,
}: {
  photos: PickerPhoto[];
  selected: number[];
  onChange: (ids: number[]) => void;
  max?: number;
  disabled?: boolean;
}) {
  const toggle = (p: PickerPhoto) => {
    if (disabled || !isCarouselPhoto(p)) return;
    if (selected.includes(p.id)) onChange(selected.filter(id => id !== p.id));
    else if (selected.length < max) onChange([...selected, p.id]);
  };

  return (
    <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
      {photos.map((p, i) => {
        const order = selected.indexOf(p.id);
        const on = order !== -1;
        const usable = isCarouselPhoto(p);
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => toggle(p)}
            disabled={disabled || !usable}
            aria-pressed={on}
            aria-label={`Fotka ${i + 1}${on ? `, ${order + 1}. v postu` : ''}${usable ? '' : ', nepodporovaný formát'}`}
            title={usable ? undefined : 'Formát HEIC do postu nejde, nahrajte JPG nebo PNG'}
            className={`relative aspect-[4/5] w-full overflow-hidden border transition-all touch-manipulation ${
              on ? 'border-blue-400 ring-2 ring-blue-400/60' : 'border-[var(--border-strong)] hover:border-blue-400/60'
            } ${usable ? '' : 'opacity-35 cursor-not-allowed'} ${disabled ? 'cursor-default' : ''}`}
          >
            <img src={p.url_cesta} alt="" loading="lazy" className={`h-full w-full object-cover ${on ? '' : 'opacity-60'}`} />
            {on && (
              <span className="absolute top-1 left-1 min-w-5 h-5 px-1 flex items-center justify-center bg-blue-500 text-[10px] font-bold text-white">
                {order + 1}
              </span>
            )}
            {on && <Check className="absolute bottom-1 right-1 w-3.5 h-3.5 text-blue-200 drop-shadow" aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}
