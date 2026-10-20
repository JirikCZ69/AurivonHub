import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';

export async function GET() {
  try {
    const data = await prisma.marketAlert.findMany({
      orderBy: { created_at: 'desc' },
      take: 20
    });
    return NextResponse.json(data);
  } catch (error) {
    console.error('Error fetching alerts:', error);
    return NextResponse.json({ error: 'Failed to fetch' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const alert = await prisma.marketAlert.create({
      data: {
        type: body.type,
        title: body.title,
        message: body.message
      }
    });
    return NextResponse.json({ success: true, alert });
  } catch (error) {
    console.error('Error creating alert:', error);
    return NextResponse.json({ error: 'Failed to create' }, { status: 500 });
  }
}
