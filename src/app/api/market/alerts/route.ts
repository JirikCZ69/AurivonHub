import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

const TYPES = new Set(['opportunity', 'warning', 'strategy']);

/** Nepřečtená upozornění (přečtená se skrývají, ale zůstávají v DB jako historie). */
export async function GET() {
  try {
    const data = await prisma.marketAlert.findMany({ where: { is_read: false }, orderBy: { created_at: 'desc' }, take: 20 });
    return NextResponse.json(data);
  } catch (error) {
    console.error('Error fetching alerts:', error);
    return NextResponse.json({ error: 'Nepodařilo se načíst upozornění' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || !TYPES.has(body.type) || typeof body.title !== 'string' || !body.title.trim() || typeof body.message !== 'string') {
    return NextResponse.json({ error: 'Neplatné upozornění (type, title, message)' }, { status: 400 });
  }
  const alert = await prisma.marketAlert.create({
    data: { type: body.type, title: body.title.trim().slice(0, 200), message: body.message.slice(0, 2000) },
  });
  return NextResponse.json({ success: true, alert });
}

/** PATCH { id } → označit jako vyřízené. */
export async function PATCH(request: Request) {
  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id <= 0 || id >= 2 ** 31) return NextResponse.json({ error: 'Chybí platné id' }, { status: 400 });
  const res = await prisma.marketAlert.updateMany({ where: { id }, data: { is_read: true } });
  if (res.count === 0) return NextResponse.json({ error: 'Upozornění nenalezeno' }, { status: 404 });
  return NextResponse.json({ success: true });
}
