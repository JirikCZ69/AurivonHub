import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'path';

const execFileAsync = promisify(execFile);

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { assetId, hookIndex = 0 } = body;

    if (!assetId) {
      return NextResponse.json({ error: 'assetId je povinný parametr' }, { status: 400 });
    }

    const asset = await prisma.marketingAsset.findUnique({
      where: { id: Number(assetId) },
      include: { zakazka: true }
    });

    if (!asset) {
      return NextResponse.json({ error: 'Marketingový podklad nebyl nalezen' }, { status: 404 });
    }

    const orderId = asset.zakazka_id;
    const znacka = asset.zakazka?.znacka || 'zakazka';
    const model = asset.zakazka?.model || '';
    const slug = `${znacka}-${model}`.toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-');
    const caseMaterial = asset.zakazka?.material_pouzdra || 'ocel';

    console.log(`[Video Cutter] Starting render for asset #${assetId} (Order #${orderId}, Hook #${hookIndex})...`);

    const cutterScript = 'C:\\Aurivon\\pipeline\\video_cutter.py';
    const args = [
      cutterScript,
      '--order-id', String(orderId),
      '--slug', String(slug),
      '--hook-index', String(hookIndex),
      '--case-material', String(caseMaterial)
    ];

    const { stdout, stderr } = await execFileAsync('python', args, {
      cwd: 'C:\\Aurivon\\pipeline',
      timeout: 120000,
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
      where: { id: Number(assetId) },
      data: {
        video_cesta: cutterResult.video_path,
        thumbnail_cesta: cutterResult.thumbnail_path,
        hook_index: hookIndex,
        kandidati_json: JSON.stringify(cutterResult.hooks),
        stav: 'READY_FOR_REVIEW'
      },
      include: { zakazka: true }
    });

    return NextResponse.json({
      success: true,
      asset: updated,
      cutter: cutterResult,
      videoUrl: `/api/media/video?assetId=${assetId}`
    });

  } catch (error: any) {
    console.error('[Render Error]', error);
    return NextResponse.json({ error: error?.message || 'Chyba při renderování videa' }, { status: 500 });
  }
}
