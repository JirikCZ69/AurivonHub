import { NextRequest, NextResponse } from 'next/server';
import { getSetting, setSetting, SETTINGS } from '@/lib/settings';
import { geminiConfigured } from '@/lib/llm';

export const dynamic = 'force-dynamic';

async function checkLocalServices() {
  let ollamaOk = false;
  let hasDeepModel = false;
  let visionOk = false;

  try {
    const res = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1500) });
    if (res.ok) {
      ollamaOk = true;
      const data = await res.json().catch(() => ({}));
      const names = (data.models || []).map((m: { name?: string }) => m.name || '');
      hasDeepModel = names.some((n: string) => n.includes('deep-model'));
    }
  } catch {}

  try {
    const res = await fetch('http://127.0.0.1:8081/health', { signal: AbortSignal.timeout(1500) });
    if (res.ok) visionOk = true;
  } catch {}

  return { ollamaOk, hasDeepModel, visionOk };
}

/** GET → stav AI enginů (Gemini, lokální Deep Model, lokální Vision Model, režim offline) */
export async function GET() {
  const [geminiVideo, aiMode, local] = await Promise.all([
    getSetting(SETTINGS.geminiVideo, '0').then(v => v === '1'),
    getSetting(SETTINGS.aiMode, 'auto'),
    checkLocalServices(),
  ]);

  return NextResponse.json({
    geminiVideo,
    aiMode: aiMode === 'offline' ? 'offline' : 'auto',
    keyConfigured: geminiConfigured(),
    local,
  });
}

/** PUT { geminiVideo?: boolean, aiMode?: 'auto' | 'offline' } */
export async function PUT(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Neplatná data' }, { status: 400 });
  }

  if (typeof body.aiMode === 'string') {
    if (body.aiMode !== 'auto' && body.aiMode !== 'offline') {
      return NextResponse.json({ error: 'aiMode musí být auto nebo offline' }, { status: 400 });
    }
    await setSetting(SETTINGS.aiMode, body.aiMode);
  }

  if (typeof body.geminiVideo === 'boolean') {
    if (body.geminiVideo && !geminiConfigured()) {
      return NextResponse.json({ error: 'V .env.local chybí GEMINI_API_KEY.' }, { status: 400 });
    }
    await setSetting(SETTINGS.geminiVideo, body.geminiVideo ? '1' : '0');
    if (body.geminiVideo) import('@/lib/ingestQueue').then(m => m.kickIngest()).catch(() => {});
  }

  const [geminiVideoVal, aiModeVal, local] = await Promise.all([
    getSetting(SETTINGS.geminiVideo, '0').then(v => v === '1'),
    getSetting(SETTINGS.aiMode, 'auto'),
    checkLocalServices(),
  ]);

  return NextResponse.json({
    geminiVideo: geminiVideoVal,
    aiMode: aiModeVal === 'offline' ? 'offline' : 'auto',
    keyConfigured: geminiConfigured(),
    local,
  });
}
