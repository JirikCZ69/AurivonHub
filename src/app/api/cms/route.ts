import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { CmsUpdateSchema } from '@/lib/zodSchemas';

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
    const parsed = CmsUpdateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Neplatná data' }, { status: 400 });
    const { id, ...data } = parsed.data;
    if (!(await prisma.webObsah.count({ where: { id } }))) return NextResponse.json({ error: 'Obsah nenalezen' }, { status: 404 });
    const content = await prisma.webObsah.update({ where: { id }, data });
    return NextResponse.json(content);
  } catch (error) {
    console.error('Error updating CMS content:', error);
    return NextResponse.json({ error: 'Failed to update CMS content' }, { status: 500 });
  }
}
