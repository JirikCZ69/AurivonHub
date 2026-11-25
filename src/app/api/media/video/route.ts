import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import fs from 'fs';
import path from 'path';
import { isInside, streamFile } from '@/lib/videoStream';
import { workspaceBase } from '@/lib/workspace';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Rozložené na části, aby se Turbopack nepokoušel bundlovat externí složky Windows.
const workspaceRoot = workspaceBase;
const uploadsRoot = () => path.join(process.cwd(), 'public', 'uploads');

/** Přehrání videa v Hubu (za přihlášením). ?assetId=… nebo ?path=… (jen uvnitř Workspace/uploads). */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const assetId = Number(searchParams.get('assetId'));
    const directPath = searchParams.get('path');

    let filePath: string | null = null;
    if (Number.isInteger(assetId) && assetId > 0 && assetId < 2 ** 31) {
      const asset = await prisma.marketingAsset.findUnique({ where: { id: assetId }, select: { video_cesta: true } });
      if (asset?.video_cesta) filePath = path.resolve(asset.video_cesta);
    } else if (directPath) {
      const resolved = path.resolve(directPath);
      if ([workspaceRoot(), uploadsRoot()].some(root => isInside(root, resolved)) && /\.(mp4|mov|m4v)$/i.test(resolved)) filePath = resolved;
    }

    if (!filePath || !fs.existsSync(/*turbopackIgnore: true*/ filePath)) {
      return NextResponse.json({ error: 'Video nenalezeno' }, { status: 404 });
    }
    return streamFile(filePath, request.headers.get('range'));
  } catch (error) {
    console.error('[Video Stream Error]', error);
    return NextResponse.json({ error: 'Video nelze přehrát' }, { status: 500 });
  }
}
