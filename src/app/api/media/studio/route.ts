import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import fs from 'fs';
import path from 'path';
import { orderFolder, orderSlug, workspaceBase } from '@/lib/workspace';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const listVideos = (dir: string) => {
  try {
    return fs.readdirSync(/*turbopackIgnore: true*/ dir).filter(f => /\.(mp4|mov|m4v)$/i.test(f)).map(f => path.join(dir, f));
  } catch {
    return [];
  }
};

/** Přehled zakázek pro Studio (jen čtení — dřív GET zakládal složky všem zakázkám). */
export async function GET() {
  try {
    const orders = await prisma.zakazka.findMany({
      where: { stav: { notIn: ['Prodano', 'Prodáno'] } },
      include: {
        zakaznik: { select: { jmeno: true } },
        marketing_assets: { orderBy: { id: 'desc' }, take: 5 },
      },
      orderBy: { id: 'desc' },
    });

    const enriched = orders.map((order) => {
      const dir = orderFolder(order);
      const footageDir = dir ? path.join(dir, 'footage') : null;
      const videoFiles = footageDir ? [...listVideos(path.join(footageDir, 'raw')), ...listVideos(footageDir)] : [];

      let timestamps: unknown[] | null = null;
      if (footageDir) {
        try {
          const parsed = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ path.join(footageDir, 'timestamps.json'), 'utf-8'));
          timestamps = Array.isArray(parsed.intervals) ? parsed.intervals : [];
        } catch { /* žádné nebo poškozené značky */ }
      }

      const renders = dir ? listVideos(path.join(dir, 'renders')).filter(f => f.toLowerCase().endsWith('.mp4')) : [];
      const lastRender = renders.sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs).at(-1) ?? null;

      return {
        id: order.id,
        znacka: order.znacka,
        model: order.model,
        kalibr: order.kalibr,
        material_pouzdra: order.material_pouzdra,
        stav: order.stav,
        zakaznikJmeno: order.zakaznik?.jmeno || 'Neznámý zákazník',
        slug: orderSlug(order.znacka, order.model),
        folderPath: dir,
        hasVideo: videoFiles.length > 0,
        videoCount: videoFiles.length,
        primaryVideoPath: videoFiles[0] || null,
        hasTimestamps: timestamps !== null,
        timestampsCount: timestamps?.length ?? 0,
        timestamps,
        lastRender,
        marketingAssets: order.marketing_assets,
      };
    });

    return NextResponse.json({ success: true, orders: enriched, workspaceBase: workspaceBase() });
  } catch (error) {
    console.error('[Studio API GET Error]', error);
    return NextResponse.json({ error: 'Chyba při načítání zakázek studia' }, { status: 500 });
  }
}

type Interval = { start_sec?: unknown; end_sec?: unknown; duration_sec?: unknown; note?: unknown };

/** Uložení časových značek z pedálu/záznamníku: { orderId, intervals[], totalDuration } */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => null);
    const orderId = Number(body?.orderId);
    const intervals: Interval[] = Array.isArray(body?.intervals) ? body.intervals : [];
    if (!Number.isInteger(orderId) || orderId <= 0 || orderId >= 2 ** 31 || !Array.isArray(body?.intervals)) {
      return NextResponse.json({ error: 'orderId a intervals jsou povinné parametry' }, { status: 400 });
    }
    if (intervals.length > 5000) return NextResponse.json({ error: 'Příliš mnoho značek' }, { status: 400 });

    const order = await prisma.zakazka.findUnique({ where: { id: orderId } });
    if (!order) return NextResponse.json({ error: `Zakázka #${orderId} nebyla nalezena` }, { status: 404 });

    // Slug z těla požadavku se ignoruje — cesta se skládá výhradně z dat v DB (žádný path traversal).
    const dir = orderFolder(order, true)!;
    const footageDir = path.join(dir, 'footage');
    fs.mkdirSync(footageDir, { recursive: true });

    const num = (v: unknown) => (Number.isFinite(Number(v)) ? Math.min(86_400, Math.max(0, Number(Number(v).toFixed(3)))) : 0);
    const clean = intervals.map((iv, idx) => {
      const start = num(iv.start_sec);
      const end = num(iv.end_sec);
      return {
        index: idx,
        state: 'ACTION',
        start_sec: start,
        end_sec: end,
        duration_sec: iv.duration_sec !== undefined ? num(iv.duration_sec) : Number((end - start).toFixed(3)),
        note: typeof iv.note === 'string' && iv.note.trim() ? iv.note.trim().slice(0, 200) : `Moment #${idx + 1}`,
      };
    }).filter(iv => iv.end_sec >= iv.start_sec);

    const payload = {
      order_id: order.id,
      slug: orderSlug(order.znacka, order.model),
      recorded_at: new Date().toISOString(),
      total_duration_sec: num(body.totalDuration),
      total_events: clean.length,
      intervals: clean,
    };
    const tsJsonPath = path.join(footageDir, 'timestamps.json');
    const tsCsvPath = path.join(footageDir, 'timestamps.csv');
    fs.writeFileSync(tsJsonPath, JSON.stringify(payload, null, 2), 'utf-8');

    const csvCell = (s: string) => `"${s.replace(/"/g, '""')}"`;
    fs.writeFileSync(tsCsvPath,
      'state,start_sec,end_sec,duration_sec,note\n' +
      clean.map(i => `${i.state},${i.start_sec},${i.end_sec},${i.duration_sec},${csvCell(i.note)}`).join('\n'),
      'utf-8');

    await prisma.orderEvent.create({
      data: {
        zakazka_id: order.id,
        typ: 'TIMESTAMPS_RECORDED',
        payload: JSON.stringify({ events_count: clean.length, total_duration_sec: payload.total_duration_sec, saved_to: tsJsonPath }),
      },
    });

    return NextResponse.json({ success: true, message: `Uloženo ${clean.length} momentů akce`, count: clean.length, jsonPath: tsJsonPath, csvPath: tsCsvPath });
  } catch (error) {
    console.error('[Studio API POST Error]', error);
    return NextResponse.json({ error: 'Chyba při ukládání časových značek' }, { status: 500 });
  }
}
