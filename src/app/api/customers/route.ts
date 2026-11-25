import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { inputError, CustomerCreateSchema } from '@/lib/zodSchemas';

export async function GET() {
  try {
    const customers = await prisma.zakaznik.findMany({
      include: {
        _count: {
          select: { zakazky: true }
        }
      },
      orderBy: {
        jmeno: 'asc'
      }
    });
    return NextResponse.json(customers);
  } catch (error) {
    console.error('Error fetching customers:', error);
    return NextResponse.json({ error: 'Failed to fetch customers' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = CustomerCreateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: inputError(parsed.error) }, { status: 400 });
    const customer = await prisma.zakaznik.create({ data: parsed.data });
    return NextResponse.json(customer, { status: 201 });
  } catch (error) {
    console.error('Error creating customer:', error);
    return NextResponse.json({ error: 'Failed to create customer' }, { status: 500 });
  }
}
