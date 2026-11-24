import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { PartCreateSchema } from '@/lib/zodSchemas';

export async function GET() {
  try {
    const parts = await prisma.dil.findMany({
      orderBy: { nazev: 'asc' },
    });
    return NextResponse.json(parts);
  } catch (error) {
    console.error('Error fetching parts:', error);
    return NextResponse.json({ error: 'Nepodařilo se načíst sklad' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = PartCreateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      const noName = parsed.error.issues.some(i => i.path[0] === 'nazev');
      return NextResponse.json({ error: noName ? 'Název dílu je povinný' : 'Neplatné číselné hodnoty (nesmí být záporné, kusy musí být celé číslo)' }, { status: 400 });
    }
    const { skladem, min_limit, ...rest } = parsed.data;
    const part = await prisma.dil.create({ data: { ...rest, skladem: skladem ?? 0, min_limit: min_limit ?? 0 } });
    return NextResponse.json(part, { status: 201 });
  } catch (error) {
    console.error('Error creating part:', error);
    return NextResponse.json({ error: 'Díl se nepodařilo uložit' }, { status: 500 });
  }
}
