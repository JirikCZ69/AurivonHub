import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { orderEventEmitter, recordOrderEvent } from '@/lib/orderEvents';
import { orderSlug } from '@/lib/workspace';

const execFileAsync = promisify(execFile);
const CUTTER = 'C:\\Aurivon\\pipeline\\video_cutter.py';

type ExecError = Error & { stdout?: string; stderr?: string; killed?: boolean };

/**
 * Spustí Python střihač (video_cutter.py) pro podklad nebo zakázku.
 * Body: { assetId? , orderId?, hookIndex = 0, targetSeconds = 60, material? }
 * Výběr jiného hooku = nový render s --hook-index (žádné předstírané „rehook za 0,05 s").
 */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Tělo požadavku není platný JSON' }, { status: 400 });

  const hookIndex = Number(body.hookIndex ?? 0);
  const targetSeconds = Number(body.targetSeconds ?? 60);
  if (!Number.isInteger(hookIndex) || hookIndex < 0 || hookIndex > 4) {
    return NextResponse.json({ error: 'hookIndex musí být 0–4' }, { status: 400 });
  }
  if (!Number.isFinite(targetSeconds) || targetSeconds < 10 || targetSeconds > 180) {
    return NextResponse.json({ error: 'targetSeconds musí být 10–180' }, { status: 400 });
  }

  let assetId: number;
  try {
    if (body.assetId) {
      const asset = await prisma.marketingAsset.findUnique({ where: { id: Number(body.assetId) } });
      if (!asset) return NextResponse.json({ error: 'Marketingový podklad nebyl nalezen' }, { status: 404 });
      assetId = asset.id;
    } else if (body.orderId) {
      const orderId = Number(body.orderId);
      const zakazka = await prisma.zakazka.findUnique({ where: { id: orderId }, select: { id: true } });
      if (!zakazka) return NextResponse.json({ error: `Zakázka #${orderId} nebyla nalezena` }, { status: 404 });
      const existing = await prisma.marketingAsset.findFirst({
        where: { zakazka_id: orderId, typ: 'REEL', stav: { notIn: ['PUBLISHED', 'PUBLISHING'] } },
        orderBy: { id: 'desc' },
      });
      assetId = existing?.id ?? (await prisma.marketingAsset.create({
        data: { zakazka_id: orderId, faze: 'SERVIS', typ: 'REEL', stav: 'PENDING', hook_index: hookIndex },
      })).id;
    } else {
      return NextResponse.json({ error: 'assetId nebo orderId je povinný parametr' }, { status: 400 });
    }
  } catch (err) {
    console.error('[Render] Příprava selhala:', err);
    return NextResponse.json({ error: 'Příprava renderu selhala' }, { status: 500 });
  }

  // Zámek: jeden render na podklad. Podmíněný update je atomický i při dvojkliku.
  const lock = await prisma.marketingAsset.updateMany({
    where: { id: assetId, stav: { notIn: ['PROCESSING', 'PUBLISHING', 'PUBLISHED'] } },
    data: { stav: 'PROCESSING', chyba_zprava: null },
  });
  if (lock.count === 0) {
    return NextResponse.json({ error: 'Pro tento podklad už render běží, nebo je publikovaný.' }, { status: 409 });
  }

  const asset = (await prisma.marketingAsset.findUnique({ where: { id: assetId }, include: { zakazka: true } }))!;
  const z = asset.zakazka;
  const material = String(body.material || z.material_pouzdra || 'ocel');
  const slug = orderSlug(z.znacka, z.model);

  const emit = (progress: number, message: string) =>
    orderEventEmitter.emit('render_progress', { orderId: z.id, assetId, progress, message });

  emit(5, 'Spouštím střih…');
  console.log(`[Video Cutter] Order #${z.id}, asset #${assetId}, hook ${hookIndex}, ${targetSeconds}s, ${material}`);

  try {
    const { stdout } = await execFileAsync('python', [
      CUTTER,
      '--order-id', String(z.id),
      '--slug', slug,
      '--hook-index', String(hookIndex),
      '--case-material', material,
      '--target-seconds', String(targetSeconds),
    ], {
      cwd: 'C:\\Aurivon\\pipeline',
      timeout: 15 * 60_000,
      maxBuffer: 32 * 1024 * 1024, // FFmpeg je upovídaný; výchozí 1 MB by render shodil
      encoding: 'utf-8',
      windowsHide: true,
    });

    const jsonStart = stdout.indexOf('{');
    const jsonEnd = stdout.lastIndexOf('}');
    if (jsonStart === -1 || jsonEnd === -1) throw new Error('Střihač nevrátil výsledek (JSON).');
    const cutter = JSON.parse(stdout.slice(jsonStart, jsonEnd + 1));
    if (!cutter.video_path) throw new Error(cutter.error || 'Střihač nevrátil cestu k videu.');

    const updated = await prisma.marketingAsset.update({
      where: { id: assetId },
      data: {
        video_cesta: cutter.video_path,
        thumbnail_cesta: cutter.thumbnail_path ?? null,
        hook_index: hookIndex,
        kandidati_json: Array.isArray(cutter.hooks) ? JSON.stringify(cutter.hooks) : asset.kandidati_json,
        meta_media_id: null, // nové video = nový Meta kontejner
        stav: 'READY_FOR_REVIEW',
      },
      include: { zakazka: true },
    });
    await recordOrderEvent(z.id, 'RENDER_COMPLETE', null, null, { assetId, hookIndex, cuts: cutter.cuts_count, durationSec: cutter.duration_sec });
    emit(100, 'Hotovo');

    return NextResponse.json({ success: true, asset: updated, cutter, videoUrl: `/api/media/video?assetId=${assetId}` });
  } catch (error) {
    const e = error as ExecError;
    const tail = (e.stderr || '').trim().split('\n').slice(-6).join('\n');
    const message = e.killed ? 'Render překročil 15 minut a byl ukončen.' : `${e.message}${tail ? `\n${tail}` : ''}`.slice(0, 1500);
    console.error('[Render Error]', message);
    await prisma.marketingAsset.update({ where: { id: assetId }, data: { stav: 'FAILED', chyba_zprava: `Render selhal: ${message}` } });
    await recordOrderEvent(z.id, 'RENDER_FAILED', null, null, { assetId, error: message.slice(0, 500) });
    emit(100, 'Render selhal');
    return NextResponse.json({ error: `Render selhal: ${message.split('\n')[0]}` }, { status: 500 });
  }
}
