export const dynamic = "force-dynamic";
import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

const parseId = async (params: Promise<{ id: string }>) => {
  const id = Number((await params).id);
  return Number.isInteger(id) && id > 0 && id < 2 ** 31 ? id : null;
};

/** Naskladnění: { addedQty } (kladné celé číslo). */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = await parseId(params);
  if (!id) return NextResponse.json({ error: 'Neplatné ID dílu' }, { status: 400 });

  const body = await request.json().catch(() => null);
  const qty = Number(body?.addedQty);
  if (!Number.isInteger(qty) || qty <= 0 || qty >= 2 ** 31 || qty > 100_000) {
    return NextResponse.json({ error: 'Počet kusů musí být kladné celé číslo' }, { status: 400 });
  }

  try {
    const part = await prisma.dil.update({ where: { id }, data: { skladem: { increment: qty } } });
    return NextResponse.json(part);
  } catch (error) {
    console.error('Restock error:', error);
    return NextResponse.json({ error: 'Díl nenalezen nebo naskladnění selhalo' }, { status: 404 });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = await parseId(params);
  if (!id) return NextResponse.json({ error: 'Neplatné ID dílu' }, { status: 400 });

  // Díl vydaný do zakázek nesmí zmizet — rozbil by se výpočet nákladů a servisní protokol.
  const used = await prisma.zakazkaDil.count({ where: { dil_id: id } });
  if (used > 0) {
    return NextResponse.json({ error: `Díl je použit v ${used} zakázkách a nelze ho smazat.` }, { status: 409 });
  }
  try {
    await prisma.dil.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete part error:', error);
    return NextResponse.json({ error: 'Díl nenalezen' }, { status: 404 });
  }
}
