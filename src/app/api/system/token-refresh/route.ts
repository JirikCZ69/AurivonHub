import { NextResponse } from 'next/server';
import { checkAndRefreshToken } from '@/lib/metaTokenDaemon';

/** Ruční spuštění kontroly/obnovy Instagram tokenu (jinak běží 1× denně v plánovači). */
export async function POST() {
  try {
    return NextResponse.json({ success: true, ...(await checkAndRefreshToken()) });
  } catch (err) {
    return NextResponse.json({ success: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
