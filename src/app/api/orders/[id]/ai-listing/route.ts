import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { z } from 'zod';
import { generateWatchListings } from '@/lib/llm';

const GenerateSchema = z.object({
  condition: z.string().optional().default('Výborný stav'),
  accessories: z.array(z.string()).optional().default([]),
  polished: z.boolean().optional().default(false),
  notes: z.string().optional()
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const resolvedParams = await params;
    const id = parseInt(resolvedParams.id);
    if (isNaN(id)) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });

    const body = await request.json();
    const data = GenerateSchema.parse(body);

    const order = await prisma.zakazka.findUnique({
      where: { id },
      include: {
        dily: { include: { dil: true } }
      }
    });

    if (!order) return NextResponse.json({ error: 'Zakázka nebyla nalezena' }, { status: 404 });

    const brand = order.znacka || 'Aurivon';
    const model = order.model || 'Vintage Masterpiece';
    const ref = order.kalibr || '';
    
    // Parse Timegrapher
    let tgData: { rate?: string; amplitude?: string; beatError?: string } | null = null;
    if (order.timegrapher_out) {
      try {
        const tg = typeof order.timegrapher_out === 'string' ? JSON.parse(order.timegrapher_out) : order.timegrapher_out;
        if (tg && tg['DU']) {
          tgData = { rate: tg['DU'].d, amplitude: tg['DU'].a, beatError: tg['DU'].b };
        }
      } catch (e) {}
    }

    // Extract changed parts
    const changedParts = order.dily.map((d: any) => d.dil.nazev);
    if (data.polished) {
      changedParts.push('leštění a obnova pouzdra');
    }

    // Call Real Local LLM (Ollama)
    console.log(`[AI Listing] Generating listings with local LLM for #${id} (${brand} ${model})...`);
    const listings = await generateWatchListings({
      brand,
      model,
      caliber: ref,
      caseMaterial: order.material_pouzdra || undefined,
      condition: data.condition,
      works: changedParts,
      timegrapher: tgData,
      accessories: data.accessories,
      price: order.cena_odhad || undefined,
      customInstructions: data.notes
    });

    // Persist timestamp & generated text in DB
    await prisma.zakazka.update({
      where: { id },
      data: { 
        lastGeneratedAt: new Date(),
        aiListingText: JSON.stringify(listings)
      }
    });

    return NextResponse.json({
      chrono24: listings.chrono24,
      ebay: listings.ebay,
      instagram: listings.instagram,
      source: listings.source
    });
  } catch (error: any) {
    console.error('AI Generation Route Error:', error);
    return NextResponse.json({ error: error?.message || 'Chyba při generování inzerátů' }, { status: 500 });
  }
}
