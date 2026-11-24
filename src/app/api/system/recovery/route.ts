import { NextResponse } from 'next/server';
import { runStartupSweeper } from '@/lib/startupSweeper';

/**
 * Ruční spuštění úklidu po pádu. Jen POST: úklid mění stav podkladů (PROCESSING → PENDING),
 * takže ho nesmí spustit obyčejné GET (prefetch, náhled odkazu…) uprostřed běžícího renderu,
 * a za běhu se týká jen úloh, se kterými se dvě hodiny nic nestalo.
 */
export async function POST() {
  try {
    return NextResponse.json({ success: true, ...(await runStartupSweeper({ minAgeMs: 2 * 3600_000 })) });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
