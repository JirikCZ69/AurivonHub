import { NextResponse } from 'next/server';
import { checkAndRefreshToken } from '@/lib/metaTokenDaemon';

export async function GET() {
  try {
    const status = await checkAndRefreshToken();
    return NextResponse.json({ success: true, ...status });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST() {
  try {
    const status = await checkAndRefreshToken();
    return NextResponse.json({ success: true, ...status });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
