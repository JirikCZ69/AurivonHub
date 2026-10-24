import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { assetId, orderId: rawOrderId, hookIndex = 0, targetSeconds = 60, material } = body;

    let asset: any = null;
    let orderId: number;
    let znacka: string;
    let model: string;
    let caseMaterial: string;

    if (assetId) {
      asset = await prisma.marketingAsset.findUnique({
        where: { id: Number(assetId) },
        include: { zakazka: true }
      });

      if (!asset) {
        return NextResponse.json({ error: 'Marketingový podklad nebyl nalezen' }, { status: 404 });
      }

      orderId = asset.zakazka_id;
      znacka = asset.zakazka?.znacka || 'zakazka';
      model = asset.zakazka?.model || '';
      caseMaterial = material || asset.zakazka?.material_pouzdra || 'ocel';
    } else if (rawOrderId) {
      orderId = Number(rawOrderId);
      const zakazka = await prisma.zakazka.findUnique({
        where: { id: orderId }
      });

      if (!zakazka) {
        return NextResponse.json({ error: `Zakázka #${orderId} nebyla nalezena` }, { status: 404 });
      }

      znacka = zakazka.znacka || 'zakazka';
      model = zakazka.model || '';
      caseMaterial = material || zakazka.material_pouzdra || 'ocel';

      // Find or create MarketingAsset for this order
      const existingAsset = await prisma.marketingAsset.findFirst({
        where: { zakazka_id: orderId, typ: 'REEL' },
        orderBy: { id: 'desc' },
        include: { zakazka: true }
      });

      if (existingAsset) {
        asset = existingAsset;
      } else {
        asset = await prisma.marketingAsset.create({
          data: {
            zakazka_id: orderId,
            faze: 'SERVIS',
            typ: 'REEL',
            stav: 'PROCESSING',
            hook_index: Number(hookIndex)
          },
          include: { zakazka: true }
        });
      }
    } else {
      return NextResponse.json({ error: 'assetId nebo orderId je povinný parametr' }, { status: 400 });
    }

    const slug = `${znacka}-${model}`.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-');

    console.log(`[Video Cutter] Starting render for Order #${orderId} (Asset #${asset.id}, Hook #${hookIndex}, Target: ${targetSeconds}s, Material: ${caseMaterial})...`);

    const cutterScript = 'C:\\Aurivon\\pipeline\\video_cutter.py';
    const args = [
      cutterScript,
      '--order-id', String(orderId),
      '--slug', String(slug),
      '--hook-index', String(hookIndex),
      '--case-material', String(caseMaterial),
      '--target-seconds', String(targetSeconds)
    ];

    const { stdout, stderr } = await execFileAsync('python', args, {
      cwd: 'C:\\Aurivon\\pipeline',
      timeout: 900000, // 15 minutes timeout to ensure complex 4K rendering never gets cut off
      encoding: 'utf-8'
    });

    // Parse JSON result from stdout
    const jsonStart = stdout.indexOf('{');
    const jsonEnd = stdout.lastIndexOf('}');
    if (jsonStart === -1 || jsonEnd === -1) {
      throw new Error(`Cutter did not return JSON. Output: ${stdout}\n${stderr}`);
    }

    const cutterResult = JSON.parse(stdout.slice(jsonStart, jsonEnd + 1));

    // Update MarketingAsset in DB
    const updated = await prisma.marketingAsset.update({
      where: { id: Number(asset.id) },
      data: {
        video_cesta: cutterResult.video_path,
        thumbnail_cesta: cutterResult.thumbnail_path,
        hook_index: Number(hookIndex),
        kandidati_json: JSON.stringify(cutterResult.hooks),
        stav: 'READY_FOR_REVIEW'
      },
      include: { zakazka: true }
    });

    return NextResponse.json({
      success: true,
      asset: updated,
      cutter: cutterResult,
      videoUrl: `/api/media/video?assetId=${asset.id}`
    });

  } catch (error: any) {
    console.error('[Render Error]', error);
    return NextResponse.json({ error: error?.message || 'Chyba při renderování videa' }, { status: 500 });
  }
}
