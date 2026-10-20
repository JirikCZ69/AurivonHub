import { NextResponse } from 'next/server';
import { syncToWeb } from '@/lib/eshopSync';

export async function POST() {
  const success = await syncToWeb();
  if (success) {
    return NextResponse.json({ success: true });
  } else {
    return NextResponse.json({ error: 'Sync failed' }, { status: 500 });
  }
}
