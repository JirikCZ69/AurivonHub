import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { TimegrapherSchema } from '@/lib/zodSchemas';

const safeParse = (raw: string | null) => {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
};

/** Zakázky, které ještě leží na ponku (pro výběr v PC agentovi / vibrografu). */
export async function GET() {
  try {
    const orders = await prisma.zakazka.findMany({
      where: { stav: { notIn: ['Hotovo', 'Dokončeno', 'Prodano', 'Prodáno', 'Na prodej'] } },
      include: { zakaznik: true },
      orderBy: { id: 'desc' },
    });

    return NextResponse.json(orders.map(o => ({
      id: o.id,
      znacka: o.znacka,
      model: o.model || '',
      stav: o.stav,
      zakaznik_jmeno: o.zakaznik?.jmeno || 'Neznámý',
      timegrapher_in: safeParse(o.timegrapher_in),
      timegrapher_out: safeParse(o.timegrapher_out),
    })));
  } catch (error) {
    console.error('Error fetching timegrapher orders:', error);
    return NextResponse.json({ error: 'Nepodařilo se načíst zakázky' }, { status: 500 });
  }
}

/**
 * Zápis měření z vibrografu (PRD §4.2 „PUT /api/agent/timegrapher").
 * Body: { orderId, stage?: 'in'|'out', timegrapher_in | timegrapher_out | timegrapher }
 */
export async function PUT(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body) return NextResponse.json({ error: 'Tělo požadavku není platný JSON' }, { status: 400 });

    const orderId = Number(body.orderId ?? body.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return NextResponse.json({ error: 'Chybí nebo je neplatné orderId' }, { status: 400 });
    }

    const stage = body.stage === 'out' || (body.stage === undefined && body.timegrapher_out) ? 'out' : 'in';
    const raw = body.timegrapher_in ?? body.timegrapher_out ?? body.timegrapher;
    if (!raw) return NextResponse.json({ error: 'Chybí data měření' }, { status: 400 });

    let value: unknown = raw;
    if (typeof raw === 'string') {
      try { value = JSON.parse(raw); } catch { return NextResponse.json({ error: 'Měření není platný JSON' }, { status: 400 }); }
    }
    const parsed = TimegrapherSchema.safeParse(value);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Neplatný formát měření (očekává se {POZICE: {d, a, b}})' }, { status: 400 });
    }

    const exists = await prisma.zakazka.findUnique({ where: { id: orderId }, select: { id: true } });
    if (!exists) return NextResponse.json({ error: `Zakázka #${orderId} neexistuje` }, { status: 404 });

    const serialized = JSON.stringify(parsed.data);
    const order = await prisma.zakazka.update({
      where: { id: orderId },
      data: stage === 'out' ? { timegrapher_out: serialized } : { timegrapher_in: serialized },
      select: { id: true, timegrapher_in: true, timegrapher_out: true },
    });

    return NextResponse.json({ success: true, stage, order });
  } catch (error) {
    console.error('Error syncing timegrapher data:', error);
    return NextResponse.json({ error: 'Uložení měření selhalo' }, { status: 500 });
  }
}
