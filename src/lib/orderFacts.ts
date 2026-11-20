import type { Dil, Zakazka, ZakazkaDil } from '@/generated/prisma/client';
import type { WatchFacts } from '@/lib/llm';
import { parseTimegrapher } from '@/lib/protocol';
import { withCustomerTexts } from '@/lib/customerTexts';

type OrderWithParts = Zakazka & { dily?: (ZakazkaDil & { dil: Dil | null })[] };

/** Řádky diagnostiky = práce, které hodinář skutečně zapsal. */
export function diagnosticLines(diagnostika: string | null | undefined): string[] {
  return (diagnostika || '')
    .split(/[\n;]+/)
    .map(s => s.trim().replace(/^[-•*]\s*/, ''))
    .filter(s => s.length > 2);
}

export function accessoriesOf(o: Zakazka): string[] {
  return [
    o.prisl_tah && 'kovový tah',
    o.prisl_kuze && 'kožený řemínek',
    o.prisl_pryz && 'pryžový řemínek',
    o.prisl_spona && 'spona',
    o.prisl_box && 'krabička',
    o.prisl_papiry && 'dokumentace',
    o.prisl_jine?.trim(),
  ].filter(Boolean) as string[];
}

/** Fakta pro AI výhradně z dat zakázky. Nic se nedoplňuje. */
export function factsFromOrder(raw: OrderWithParts, extra?: Partial<WatchFacts>): WatchFacts {
  // Texty opravené AI (diakritika, velká písmena) — viz lib/customerTexts.ts; bez nich originál.
  const o = withCustomerTexts(raw);
  const parts = (o.dily || []).map(d => d.dil?.nazev).filter(Boolean).map(n => `výměna: ${n}`);
  return {
    brand: o.znacka,
    model: o.model,
    caliber: o.kalibr,
    caseMaterial: o.material_pouzdra,
    serial: o.serial_number,
    works: [...diagnosticLines(o.diagnostika), ...parts],
    timegrapher: parseTimegrapher(o.timegrapher_out),
    accessories: accessoriesOf(o),
    price: o.cena_odhad,
    ...extra,
  };
}
