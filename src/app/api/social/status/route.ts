import { NextResponse } from 'next/server';
import { getInstagramStatus } from '@/lib/instagram';

/** Stav napojení Instagramu bez vedlejších efektů (UI ho čte při každém načtení). */
export async function GET() {
  return NextResponse.json(await getInstagramStatus());
}
