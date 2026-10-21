import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import fs from 'fs';
import path from 'path';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function getWorkspaceBase(): string {
  return ['C:', 'Aurivon', 'Workspace'].join(path.sep);
}

function resolveOrderFolder(orderId: number, slug: string): string {
  const base = getWorkspaceBase();
  const paddedId = String(orderId).padStart(4, '0');
  const directName = `${paddedId}_${slug}`;
  const directPath = path.join(base, directName);

  if (fs.existsSync(directPath)) {
    return directPath;
  }

  // Scan directory for partial match
  if (fs.existsSync(base)) {
    const entries = fs.readdirSync(base);
    const matched = entries.find(e => e.startsWith(`${paddedId}_`)) || entries.find(e => e.includes(String(orderId)));
    if (matched) {
      return path.join(base, matched);
    }
  }

  // Fallback: create direct folder
  fs.mkdirSync(directPath, { recursive: true });
  return directPath;
}

export async function GET() {
  try {
    const orders = await prisma.zakazka.findMany({
      include: {
        zakaznik: {
          select: { jmeno: true, email: true, ig_handle: true }
        },
        marketing_assets: {
          orderBy: { id: 'desc' },
          take: 5
        }
      },
      orderBy: { id: 'desc' }
    });

    const base = getWorkspaceBase();

    const enriched = orders.map((order) => {
      const znacka = order.znacka || 'zakazka';
      const model = order.model || '';
      const slug = `${znacka}-${model}`.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-');
      const orderDir = resolveOrderFolder(order.id, slug);
      const footageDir = path.join(orderDir, 'footage');
      const rawDir = path.join(footageDir, 'raw');
      const rendersDir = path.join(orderDir, 'renders');

      // Video detection
      const videoFiles: string[] = [];
      const searchDirs = [rawDir, footageDir];

      searchDirs.forEach((dir) => {
        if (fs.existsSync(/*turbopackIgnore: true*/ dir)) {
          try {
            const files = fs.readdirSync(/*turbopackIgnore: true*/ dir);
            files.forEach((file) => {
              const lower = file.toLowerCase();
              if (lower.endsWith('.mp4') || lower.endsWith('.mov')) {
                videoFiles.push(path.join(dir, file));
              }
            });
          } catch {
            // ignore unreadable dirs
          }
        }
      });

      // Timestamps detection
      let hasTimestamps = false;
      let timestampsCount = 0;
      let timestampsData = null;
      const tsPath = path.join(footageDir, 'timestamps.json');

      if (fs.existsSync(/*turbopackIgnore: true*/ tsPath)) {
        try {
          const raw = fs.readFileSync(/*turbopackIgnore: true*/ tsPath, 'utf-8');
          const parsed = JSON.parse(raw);
          hasTimestamps = true;
          timestampsCount = Array.isArray(parsed.intervals) ? parsed.intervals.length : 0;
          timestampsData = parsed.intervals || [];
        } catch {
          // corrupted or incomplete JSON
        }
      }

      // Renders detection
      let lastRender: string | null = null;
      if (fs.existsSync(/*turbopackIgnore: true*/ rendersDir)) {
        try {
          const renderFiles = fs.readdirSync(/*turbopackIgnore: true*/ rendersDir).filter(f => f.endsWith('.mp4'));
          if (renderFiles.length > 0) {
            lastRender = path.join(rendersDir, renderFiles[renderFiles.length - 1]);
          }
        } catch {
          // ignore
        }
      }

      return {
        id: order.id,
        znacka: order.znacka,
        model: order.model,
        kalibr: order.kalibr,
        material_pouzdra: order.material_pouzdra || 'Ocel',
        stav: order.stav,
        zakaznikJmeno: order.zakaznik?.jmeno || 'Neznámý zákazník',
        slug,
        folderPath: orderDir,
        hasVideo: videoFiles.length > 0,
        videoCount: videoFiles.length,
        primaryVideoPath: videoFiles[0] || null,
        hasTimestamps,
        timestampsCount,
        timestamps: timestampsData,
        lastRender,
        marketingAssets: order.marketing_assets
      };
    });

    return NextResponse.json({
      success: true,
      orders: enriched,
      workspaceBase: base
    });
  } catch (error: any) {
    console.error('[Studio API GET Error]', error);
    return NextResponse.json({ error: error?.message || 'Chyba při načítání zakázek studia' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { orderId, slug, intervals, totalDuration } = body;

    if (!orderId || !Array.isArray(intervals)) {
      return NextResponse.json({ error: 'orderId a intervals jsou povinné parametry' }, { status: 400 });
    }

    const order = await prisma.zakazka.findUnique({
      where: { id: Number(orderId) }
    });

    if (!order) {
      return NextResponse.json({ error: `Zakázka #${orderId} nebyla nalezena` }, { status: 404 });
    }

    const calculatedSlug = slug || `${order.znacka}-${order.model || ''}`.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-');
    const orderDir = resolveOrderFolder(order.id, calculatedSlug);
    const footageDir = path.join(orderDir, 'footage');
    fs.mkdirSync(footageDir, { recursive: true });

    const tsJsonPath = path.join(footageDir, 'timestamps.json');
    const tsCsvPath = path.join(footageDir, 'timestamps.csv');

    // 1. Write timestamps.json
    const payloadJson = {
      order_id: order.id,
      slug: calculatedSlug,
      recorded_at: new Date().toISOString(),
      total_duration_sec: Number(totalDuration || 0),
      total_events: intervals.length,
      intervals: intervals.map((iv: any, idx: number) => ({
        index: idx,
        state: 'ACTION',
        start_sec: Number(Number(iv.start_sec || 0).toFixed(3)),
        end_sec: Number(Number(iv.end_sec || 0).toFixed(3)),
        duration_sec: Number(Number(iv.duration_sec || (iv.end_sec - iv.start_sec)).toFixed(3)),
        note: iv.note || `Moment #${idx + 1}`
      }))
    };

    fs.writeFileSync(tsJsonPath, JSON.stringify(payloadJson, null, 2), 'utf-8');

    // 2. Write timestamps.csv
    const csvHeader = 'state,start_sec,end_sec,duration_sec,note\n';
    const csvRows = payloadJson.intervals
      .map((i: any) => `${i.state},${i.start_sec},${i.end_sec},${i.duration_sec},"${i.note}"`)
      .join('\n');
    fs.writeFileSync(tsCsvPath, csvHeader + csvRows, 'utf-8');

    // 3. Log event into Prisma
    await prisma.orderEvent.create({
      data: {
        zakazka_id: order.id,
        typ: 'TIMESTAMPS_RECORDED',
        payload: JSON.stringify({
          events_count: intervals.length,
          total_duration_sec: totalDuration,
          saved_to: tsJsonPath
        })
      }
    });

    return NextResponse.json({
      success: true,
      message: `Úspěšně uloženo ${intervals.length} momentů akce`,
      count: intervals.length,
      jsonPath: tsJsonPath,
      csvPath: tsCsvPath
    });
  } catch (error: any) {
    console.error('[Studio API POST Error]', error);
    return NextResponse.json({ error: error?.message || 'Chyba při ukládání časových značek' }, { status: 500 });
  }
}
