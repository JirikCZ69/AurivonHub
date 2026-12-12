import { NextResponse } from 'next/server';
import { z } from 'zod';
import { saveTimegrapher } from '@/lib/timegrapherStore';
import { formatTgEntry, TG_POSITIONS } from '@/lib/tgRecord';

export const dynamic = 'force-dynamic';

const reading = (min: number, max: number) => z.number().min(min).max(max).nullish().transform(v => v ?? null);
const SaveSchema = z.object({
  orderId: z.number().int().positive().lt(2 ** 31),
  stage: z.enum(['in', 'out']),
  position: z.enum(TG_POSITIONS),
  rate: reading(-999, 999),
  amplitude: reading(0, 400),
  beatError: reading(0, 20),
});

/**
 * Uloží jednu změřenou polohu z Timegrapheru v Hubu do zakázky (sloučí s ostatními polohami).
 * Tělo: { orderId, stage: 'in'|'out', position: 'DU'|'DD'|'CL'|'CR'|'CU'|'CD', rate, amplitude, beatError } (null = nezměřeno).
 */
export async function POST(request: Request) {
  try {
    const text = await request.text();
    if (text.length > 4096) return NextResponse.json({ error: 'Příliš velký požadavek' }, { status: 413 });
    let body: unknown;
    try { body = JSON.parse(text); } catch { return NextResponse.json({ error: 'Tělo požadavku není platný JSON' }, { status: 400 }); }
    const parsed = SaveSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: 'Neplatné měření (chod ±999 s/d, amplituda 0–400°, chyba úderu 0–20 ms)' }, { status: 400 });
    const { orderId, stage, position, rate, amplitude, beatError } = parsed.data;
    if (rate == null && amplitude == null && beatError == null) return NextResponse.json({ error: 'Není co uložit — poloha nemá žádnou hodnotu' }, { status: 400 });

    const values = formatTgEntry(rate, amplitude, beatError);
    const saved = await saveTimegrapher(orderId, stage, { [position]: values }, { merge: true });
    if (!saved) return NextResponse.json({ error: `Zakázka #${orderId} neexistuje` }, { status: 404 });

    const parse = (raw: string | null) => { try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
    return NextResponse.json({
      success: true, stage, position, values,
      timegrapher_in: parse(saved.order.timegrapher_in),
      timegrapher_out: parse(saved.order.timegrapher_out),
      ...(saved.stav ? { stav: saved.stav } : {}),
    });
  } catch (error) {
    console.error('Error saving timegrapher position:', error);
    return NextResponse.json({ error: 'Uložení měření selhalo' }, { status: 500 });
  }
}
