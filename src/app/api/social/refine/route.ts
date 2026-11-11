import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { LLMUnavailableError, refineCaptionWithAI } from '@/lib/llm';
import { factsFromOrder } from '@/lib/orderFacts';

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const instruction = typeof body?.instruction === 'string' ? body.instruction.trim() : '';
  const currentCaption = typeof body?.currentCaption === 'string' ? body.currentCaption : '';
  const assetId = body?.assetId !== undefined ? Number(body.assetId) : null;

  if (!instruction) return NextResponse.json({ error: 'Instrukce pro AI nesmí být prázdná' }, { status: 400 });
  if (instruction.length > 1000) return NextResponse.json({ error: 'Instrukce je příliš dlouhá' }, { status: 400 });
  if (assetId !== null && (!Number.isInteger(assetId) || assetId <= 0)) {
    return NextResponse.json({ error: 'Neplatné assetId' }, { status: 400 });
  }

  try {
    const asset = assetId
      ? await prisma.marketingAsset.findUnique({ where: { id: assetId }, include: { zakazka: { include: { dily: { include: { dil: true } } } } } })
      : null;
    if (assetId && !asset) return NextResponse.json({ error: 'Podklad nenalezen' }, { status: 404 });

    const refinedCaption = await refineCaptionWithAI(
      currentCaption || asset?.titulek || '',
      instruction,
      // Na Instagram cena nikdy nejde (jen odkaz na web) — AI ji proto ani nedostane.
      asset?.zakazka ? { ...factsFromOrder(asset.zakazka), price: null } : undefined,
    );

    // Uloží se jen skutečný výstup AI — při výpadku zůstává původní text netknutý.
    if (asset) {
      await prisma.marketingAsset.update({ where: { id: asset.id }, data: { titulek: refinedCaption } });
    }

    return NextResponse.json({ success: true, refinedCaption });
  } catch (error) {
    if (error instanceof LLMUnavailableError) {
      return NextResponse.json({ error: 'AI teď není dostupná, popisek zůstal beze změny.' }, { status: 503 });
    }
    console.error('[AI Refine Error]', error);
    return NextResponse.json({ error: 'Chyba při úpravě textu' }, { status: 500 });
  }
}
