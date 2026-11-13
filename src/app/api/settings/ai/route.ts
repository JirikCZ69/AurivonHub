import { NextRequest, NextResponse } from 'next/server';
import { getSetting, setSetting, SETTINGS } from '@/lib/settings';
import { geminiConfigured } from '@/lib/llm';

export const dynamic = 'force-dynamic';

/** GET → { geminiVideo, keyConfigured } */
export async function GET() {
  return NextResponse.json({
    geminiVideo: (await getSetting(SETTINGS.geminiVideo, '0')) === '1',
    keyConfigured: geminiConfigured(),
  });
}

/** PUT { geminiVideo: boolean } — zapnutí rovnou doplní popis u už analyzovaných natáčení. */
export async function PUT(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (typeof body?.geminiVideo !== 'boolean') return NextResponse.json({ error: 'geminiVideo musí být true/false' }, { status: 400 });
  if (body.geminiVideo && !geminiConfigured()) {
    return NextResponse.json({ error: 'V .env.local chybí GEMINI_API_KEY.' }, { status: 400 });
  }
  await setSetting(SETTINGS.geminiVideo, body.geminiVideo ? '1' : '0');
  if (body.geminiVideo) import('@/lib/ingestQueue').then(m => m.kickIngest()).catch(() => {});
  return NextResponse.json({ geminiVideo: body.geminiVideo });
}
