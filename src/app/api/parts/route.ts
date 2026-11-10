import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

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
    const body = await request.json();

    if (!body.nazev || typeof body.nazev !== 'string' || body.nazev.trim() === '') {
      return NextResponse.json({ error: 'Název dílu je povinný' }, { status: 400 });
    }

    const skladem = body.skladem ? parseInt(body.skladem) : 0;
    const min_limit = body.min_limit ? parseInt(body.min_limit) : 0;
    const nakupni_cena = body.nakupni_cena ? parseFloat(body.nakupni_cena) : null;
    const prodejni_cena = body.prodejni_cena ? parseFloat(body.prodejni_cena) : null;

    if (
      (skladem !== null && isNaN(skladem)) || skladem < 0 ||
      (min_limit !== null && isNaN(min_limit)) || min_limit < 0 ||
      (nakupni_cena !== null && isNaN(nakupni_cena)) || nakupni_cena !== null && nakupni_cena < 0 ||
      (prodejni_cena !== null && isNaN(prodejni_cena)) || prodejni_cena !== null && prodejni_cena < 0
    ) {
      return NextResponse.json({ error: 'Neplatné číselné hodnoty (nesmí být záporné)' }, { status: 400 });
    }

    const part = await prisma.dil.create({
      data: {
        nazev: body.nazev.trim(),
        kategorie: body.kategorie || null,
        lokace: body.lokace || null,
        kompatibilita: body.kompatibilita || null,
        skladem,
        min_limit,
        nakupni_cena,
        prodejni_cena,
      }
    });
    return NextResponse.json(part, { status: 201 });
  } catch (error) {
    console.error('Error creating part:', error);
    return NextResponse.json({ error: 'Failed to create part' }, { status: 500 });
  }
}
