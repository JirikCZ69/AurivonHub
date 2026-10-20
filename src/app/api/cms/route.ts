import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export async function GET() {
  try {
    const content = await prisma.webObsah.findMany({
      orderBy: {
        sekce: 'asc'
      }
    });
    return NextResponse.json(content);
  } catch (error) {
    console.error('Error fetching CMS content:', error);
    return NextResponse.json({ error: 'Failed to fetch CMS content' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json();
    const { id, sekce, nadpis, obsah_text } = body;

    if (!id) {
      return NextResponse.json({ error: 'ID is required for update' }, { status: 400 });
    }

    const content = await prisma.webObsah.update({
      where: { id: parseInt(id) },
      data: {
        sekce,
        nadpis,
        obsah_text
      }
    });

    return NextResponse.json(content);
  } catch (error) {
    console.error('Error updating CMS content:', error);
    return NextResponse.json({ error: 'Failed to update CMS content' }, { status: 500 });
  }
}
