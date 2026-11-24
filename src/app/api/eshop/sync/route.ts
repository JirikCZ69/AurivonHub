import { NextResponse } from 'next/server';
import { syncToWeb } from '@/lib/eshopSync';

export async function POST() {
  const result = await syncToWeb();
  if (result.success) return NextResponse.json({ success: true });
  return NextResponse.json({ error: 'Synchronizace katalogu selhala' }, { status: 500 });
}
