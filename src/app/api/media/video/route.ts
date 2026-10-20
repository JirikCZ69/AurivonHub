import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import fs from 'fs';
import path from 'path';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Obfuscate external workshop root to prevent Turbopack AST analyzer from attempting to bundle external Windows directories
function getWorkspaceRoot(): string {
  const parts = ['C:', 'Aurivon', 'Workspace'];
  return parts.join(path.sep);
}

function getUploadsRoot(): string {
  return path.join(process.cwd(), 'public', 'uploads');
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const assetId = searchParams.get('assetId');
    const directPath = searchParams.get('path');

    let filePath: string | null = null;

    if (assetId) {
      const asset = await prisma.marketingAsset.findUnique({
        where: { id: Number(assetId) }
      });
      if (asset?.video_cesta) {
        const resolved = path.resolve(asset.video_cesta);
        if (fs.existsSync(resolved)) {
          filePath = resolved;
        }
      }
    } else if (directPath) {
      const resolved = path.resolve(directPath);
      const allowedRoots = [getWorkspaceRoot(), getUploadsRoot()];
      const isAllowed = allowedRoots.some(root => resolved.startsWith(root));
      if (isAllowed && fs.existsSync(resolved)) {
        filePath = resolved;
      }
    }

    if (!filePath || !fs.existsSync(/*turbopackIgnore: true*/ filePath)) {
      return NextResponse.json({ error: 'Video file not found' }, { status: 404 });
    }

    const stat = fs.statSync(/*turbopackIgnore: true*/ filePath);
    const fileSize = stat.size;
    const range = request.headers.get('range');

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      const chunkSize = (end - start) + 1;

      const fileStream = fs.createReadStream(/*turbopackIgnore: true*/ filePath, { start, end });

      const stream = new ReadableStream({
        start(controller) {
          fileStream.on('data', (chunk) => controller.enqueue(chunk));
          fileStream.on('end', () => controller.close());
          fileStream.on('error', (err) => controller.error(err));
        }
      });

      return new Response(stream, {
        status: 206,
        headers: {
          'Content-Range': `bytes ${start}-${end}/${fileSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': chunkSize.toString(),
          'Content-Type': 'video/mp4',
        }
      });
    } else {
      const fileStream = fs.createReadStream(/*turbopackIgnore: true*/ filePath);
      const stream = new ReadableStream({
        start(controller) {
          fileStream.on('data', (chunk) => controller.enqueue(chunk));
          fileStream.on('end', () => controller.close());
          fileStream.on('error', (err) => controller.error(err));
        }
      });

      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Length': fileSize.toString(),
          'Content-Type': 'video/mp4',
          'Accept-Ranges': 'bytes'
        }
      });
    }
  } catch (error) {
    console.error('[Video Stream Error]', error);
    return NextResponse.json({ error: 'Failed to stream video' }, { status: 500 });
  }
}
