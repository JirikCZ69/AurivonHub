import { NextResponse } from 'next/server';

export async function GET() {
  const bridgeUrl = process.env.PC_AGENT_BRIDGE_URL || 'http://127.0.0.1:8301';
  
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);

    const res = await fetch(`${bridgeUrl}/health`, {
      signal: controller.signal,
      cache: 'no-store'
    });
    clearTimeout(timeout);

    if (res.ok) {
      const data = await res.json();
      return NextResponse.json({
        online: true,
        bridgeUrl,
        service: data.service || 'PC Agent Bridge',
        workspace: data.workspace
      });
    }

    return NextResponse.json({ online: false, bridgeUrl, status: res.status });
  } catch (err: any) {
    return NextResponse.json({
      online: false,
      bridgeUrl,
      reason: 'Agent bridge server neodpovídá (offline)'
    });
  }
}
