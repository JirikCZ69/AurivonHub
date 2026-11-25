import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { formatWatchFacts, LLMUnavailableError, refineCaptionWithAI } from '@/lib/llm';
import { checkClaims, phasesShown } from '@/lib/postCaption';
import { factsFromOrder } from '@/lib/orderFacts';

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const instruction = typeof body?.instruction === 'string' ? body.instruction.trim() : '';
  const currentCaption = typeof body?.currentCaption === 'string' ? body.currentCaption.slice(0, 4000) : '';
  const assetId = body?.assetId !== undefined ? Number(body.assetId) : null;

  if (!instruction) return NextResponse.json({ error: 'Instrukce pro AI nesmí být prázdná' }, { status: 400 });
  if (instruction.length > 1000) return NextResponse.json({ error: 'Instrukce je příliš dlouhá' }, { status: 400 });
  if (assetId !== null && (!Number.isInteger(assetId) || assetId <= 0 || assetId >= 2 ** 31)) {
    return NextResponse.json({ error: 'Neplatné assetId' }, { status: 400 });
  }

  try {
    const asset = assetId
      ? await prisma.marketingAsset.findUnique({ where: { id: assetId }, include: { zakazka: { include: { dily: { include: { dil: true } } } } } })
      : null;
    if (assetId && !asset) return NextResponse.json({ error: 'Podklad nenalezen' }, { status: 404 });

    // Na Instagram cena nikdy nejde (jen odkaz na web) — AI ji proto ani nedostane.
    const facts = asset?.zakazka ? { ...factsFromOrder(asset.zakazka), price: null } : undefined;
    const raw = await refineCaptionWithAI(currentCaption || asset?.titulek || '', instruction, facts);
    // Věty s tvrzením bez opory v zakázce (nebo v tom, co ukazuje video) se vyřadí — i když o ně hodinář požádal;
    // patří nejdřív zapsat do zakázky.
    const factsText = `${facts ? formatWatchFacts(facts) : ''}
${asset ? phasesShown(asset).join(', ') : ''}`;
    const { text: refinedCaption, removed } = checkClaims(raw, factsText);

    // Uloží se jen skutečný výstup AI — při výpadku zůstává původní text netknutý.
    if (asset) {
      const saved = await prisma.marketingAsset.updateMany({
        where: { id: asset.id, stav: { notIn: ['PUBLISHING', 'PUBLISHED'] } },
        data: { titulek: refinedCaption.slice(0, 2200), meta_media_id: null },
      });
      if (saved.count !== 1) return NextResponse.json({ error: 'Příspěvek je na Instagramu, popisek se tu nemění.' }, { status: 409 });
    }

    return NextResponse.json({
      success: true, refinedCaption,
      note: removed.length ? `Vyřazeno tvrzení bez opory v zakázce: ${removed.map(r => r.split(':')[0]).join(', ')}. Doplňte ho do zakázky.` : null,
    });
  } catch (error) {
    if (error instanceof LLMUnavailableError) {
      return NextResponse.json({ error: 'AI teď není dostupná, popisek zůstal beze změny.' }, { status: 503 });
    }
    console.error('[AI Refine Error]', error);
    return NextResponse.json({ error: 'Chyba při úpravě textu' }, { status: 500 });
  }
}
