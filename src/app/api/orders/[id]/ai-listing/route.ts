import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { z } from 'zod';
import { generateWatchListings } from '@/lib/llm';
import { factsFromOrder } from '@/lib/orderFacts';

const GenerateSchema = z.object({
  /** Stav hodinek, jen pokud ho hodinář výslovně zadal. Nic se nepředvyplňuje. */
  condition: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(1000).optional(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return NextResponse.json({ error: 'Neplatné ID zakázky' }, { status: 400 });

    const parsed = GenerateSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: 'Neplatné parametry generování' }, { status: 400 });

    const order = await prisma.zakazka.findUnique({ where: { id }, include: { dily: { include: { dil: true } } } });
    if (!order) return NextResponse.json({ error: 'Zakázka nebyla nalezena' }, { status: 404 });

    const listings = await generateWatchListings(factsFromOrder(order, {
      condition: parsed.data.condition || order.eshop_kondice_cs || null,
      customInstructions: parsed.data.notes,
    }));

    await prisma.zakazka.update({
      where: { id },
      data: { lastGeneratedAt: new Date(), aiListingText: JSON.stringify(listings) },
    });

    return NextResponse.json(listings);
  } catch (error) {
    console.error('AI Generation Route Error:', error);
    return NextResponse.json({ error: 'Chyba při generování inzerátů' }, { status: 500 });
  }
}
