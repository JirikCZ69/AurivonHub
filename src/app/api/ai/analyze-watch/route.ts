import { NextResponse } from 'next/server';
import { analyzeWatchWithVision } from '@/lib/llm';

const MAX_BASE64_CHARS = 14_000_000; // ≈ 10 MB obrázku

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const imageBase64: unknown = body?.imageBase64;
  if (typeof imageBase64 !== 'string' || imageBase64.length < 100) {
    return NextResponse.json({ error: 'Chybí fotografie hodinek (imageBase64)' }, { status: 400 });
  }
  if (imageBase64.length > MAX_BASE64_CHARS) {
    return NextResponse.json({ error: 'Fotografie je příliš velká (max. 10 MB)' }, { status: 413 });
  }

  try {
    const result = await analyzeWatchWithVision(imageBase64, {
      size: typeof body.size === 'string' ? body.size : undefined,
      serial: typeof body.serial === 'string' ? body.serial : undefined,
      price: typeof body.price === 'string' ? body.price : undefined,
    });
    return NextResponse.json(result);
  } catch (error) {
    console.error('AI Analyze Watch Error:', error);
    return NextResponse.json({ error: 'AI analýza hodinek teď není dostupná. Údaje vyplňte ručně.' }, { status: 503 });
  }
}
