import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export async function GET() {
  try {
    const assets = await prisma.marketingAsset.findMany({
      include: {
        zakazka: {
          include: {
            fotky: true
          }
        }
      },
      orderBy: { vytvoreno_kdy: 'desc' }
    });

    return NextResponse.json({ assets });
  } catch (error) {
    console.error('Failed to fetch marketing assets:', error);
    return NextResponse.json({ error: 'Chyba při načítání marketingových podkladů' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const { orderId, type = 'REEL', prompt } = body;

    // Find target order or recent active order
    const order = orderId 
      ? await prisma.zakazka.findUnique({ where: { id: orderId } })
      : await prisma.zakazka.findFirst({
          where: {
            OR: [
              { stav: 'Hotovo' },
              { stav: 'Na prodej' },
              { stav: 'Diagnostika' },
              { stav: 'Přijato' }
            ]
          },
          orderBy: { id: 'desc' }
        });

    if (!order) {
      return NextResponse.json({ error: 'Nenalezena žádná zakázka pro generování návrhu' }, { status: 404 });
    }

    const brand = order.znacka || 'Aurivon';
    const model = order.model || 'Atelier Masterpiece';

    const defaultHooks = [
      { index: 0, time_start: 4.2, duration: 2.0, score: 96.4, label: 'Explozivní zaklapnutí dýnka' },
      { index: 1, time_start: 12.8, duration: 2.0, score: 88.2, label: 'Usazení setrvačky pinzetou' },
      { index: 2, time_start: 21.5, duration: 2.0, score: 81.0, label: 'Olejování rubínového kamene' },
      { index: 3, time_start: 34.1, duration: 2.0, score: 74.5, label: 'Zrcadlový lesk po leštění' },
      { index: 4, time_start: 45.0, duration: 2.0, score: 68.9, label: 'Start strojku na vibrografu' },
    ];

    let caption = '';
    let hashtags = '';

    try {
      const { queryOllama } = await import('@/lib/llm');
      const llmPrompt = type === 'REEL'
        ? `Napiš úderný Instagram Reel popisek v češtině pro hodinky ${brand} ${model} v hodinářském ateliéru Aurivon. 
Zaměř se na precizní mechaniku, zvuk kalibru a ruční práci. Použij první osobu ("provedl jsem", "dorazily ke mně"), odrážky servisu a na konci 3-5 hashtagů včetně #Aurivon. ${prompt ? `Příkaz od hodináře: "${prompt}"` : ''}`
        : `Napiš prestižní Instagram Carousel popisek v češtině pro hodinky ${brand} ${model} nabízené ateliérem Aurivon.
Vyzdvihni původní stav, servis strojku a sběratelskou hodnotu. Použij styl značky Aurivon, odrážky a na konci 3-5 hashtagů včetně #Aurivon. ${prompt ? `Příkaz od hodináře: "${prompt}"` : ''}`;

      caption = await queryOllama(llmPrompt, {
        temperature: 0.7,
        timeoutMs: 35000
      });
      hashtags = `#aurivon #${brand.replace(/\\s+/g, '')} #watchmaker #hodinar #vintagewatch`;
    } catch (e) {
      console.warn('[Social Asset LLM Fallback]', e);
      if (type === 'REEL') {
        caption = `Každý detail rozhoduje. Restaurování mechanických ${brand} ${model} v dílně Aurivon Atelier. Poslechněte si ten čistý mechanický zvuk po usazení setrvačky.\n\n${prompt ? `[Příkaz: ${prompt}]\n\n` : ''}Kompletní servisní protokol a záruka přesnosti.\n\n#aurivon #watchmaker #watchrestoration #asmrhorology #vintagewatch`;
      } else {
        caption = `Do naší kurátorské sbírky přibyly tyto výjimečné ${brand} ${model}. Prošly kompletní generální revizí v naší hodinářské dílně, vyčištěním v ultrazvuku a seřízením na vibrografu.\n\n${prompt ? `[Příkaz: ${prompt}]\n\n` : ''}Detailní specifikace a certifikát přesnosti chodu na našem webu.\n\n#aurivon #watchforsale #curatedwatches #horology #collectorwatch`;
      }
      hashtags = '#aurivon #watchmaker #watchrestoration #vintagewatch';
    }

    const newAsset = await prisma.marketingAsset.create({
      data: {
        zakazka_id: order.id,
        faze: order.stav === 'Na prodej' ? 'FLIP' : 'SERVIS',
        typ: type,
        stav: 'READY_FOR_REVIEW',
        hook_index: 0,
        kandidati_json: JSON.stringify(defaultHooks),
        titulek: caption,
        hashtagy: hashtags
      },
      include: {
        zakazka: {
          include: { fotky: true }
        }
      }
    });

    return NextResponse.json({ success: true, asset: newAsset });
  } catch (error) {
    console.error('Failed to create proposal:', error);
    return NextResponse.json({ error: 'Chyba při generování návrhu' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const { id, titulek, hashtagy, hook_index, stav } = body;

    if (!id) return NextResponse.json({ error: 'ID is required' }, { status: 400 });

    const updated = await prisma.marketingAsset.update({
      where: { id: Number(id) },
      data: {
        ...(titulek !== undefined && { titulek }),
        ...(hashtagy !== undefined && { hashtagy }),
        ...(hook_index !== undefined && { hook_index: Number(hook_index) }),
        ...(stav !== undefined && { stav })
      },
      include: {
        zakazka: {
          include: { fotky: true }
        }
      }
    });

    return NextResponse.json({ success: true, asset: updated });
  } catch (error) {
    console.error('Failed to update asset:', error);
    return NextResponse.json({ error: 'Chyba při aktualizaci podkladu' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'ID is required' }, { status: 400 });
    }

    await prisma.marketingAsset.delete({
      where: { id: Number(id) }
    });

    return NextResponse.json({ success: true, id: Number(id) });
  } catch (error) {
    console.error('Failed to delete marketing asset:', error);
    return NextResponse.json({ error: 'Chyba při odstraňování návrhu' }, { status: 500 });
  }
}
