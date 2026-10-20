import { NextResponse } from 'next/server';
import { runStartupSweeper } from '@/lib/startupSweeper';

export async function POST() {
  try {
    const report = await runStartupSweeper();
    return NextResponse.json({ success: true, ...report });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function GET() {
  try {
    const report = await runStartupSweeper();
    return NextResponse.json({ success: true, ...report });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
