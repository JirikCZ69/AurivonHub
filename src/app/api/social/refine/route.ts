import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { refineCaptionWithAI } from '@/lib/llm';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { assetId, currentCaption, instruction, brand, model } = body;

    if (!instruction || !instruction.trim()) {
      return NextResponse.json({ error: 'Instrukce pro AI nesmí být prázdná' }, { status: 400 });
    }

    let watchBrand = brand;
    let watchModel = model;

    // If assetId is provided, get context from DB if not passed directly
    if (assetId) {
      const asset = await prisma.marketingAsset.findUnique({
        where: { id: Number(assetId) },
        include: { zakazka: true }
      });
      if (asset && asset.zakazka) {
        watchBrand = watchBrand || asset.zakazka.znacka;
        watchModel = watchModel || asset.zakazka.model || undefined;
      }
    }

    console.log(`[AI Refine] Refining caption with local LLM for "${instruction}"...`);
    const refinedCaption = await refineCaptionWithAI(
      currentCaption || '',
      instruction.trim(),
      { brand: watchBrand, model: watchModel }
    );

    // If assetId exists, persist the new caption directly into SQLite
    if (assetId) {
      await prisma.marketingAsset.update({
        where: { id: Number(assetId) },
        data: { titulek: refinedCaption }
      });
    }

    return NextResponse.json({
      success: true,
      refinedCaption
    });
  } catch (error: any) {
    console.error('[AI Refine Error]', error);
    return NextResponse.json({ error: error?.message || 'Chyba při úpravě textu' }, { status: 500 });
  }
}
