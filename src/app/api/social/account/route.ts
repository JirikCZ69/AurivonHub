import { NextResponse } from 'next/server';
import { getAccountTrend } from '@/lib/igAccount';

/** Denní zhlédnutí a dosah celého IG účtu za 7 dní (cache 1 h, chyba vrací poslední dobrá data). */
export async function GET() {
  return NextResponse.json(await getAccountTrend(false, true));
}
