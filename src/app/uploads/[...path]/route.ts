import { NextRequest, NextResponse } from 'next/server';
import { promises as fs } from 'fs';
import path from 'path';

/**
 * Soubory nahrané za běhu (fotky zakázek, IG výřezy). Produkční Next.js obsluhuje z public/
 * jen soubory, které existovaly při buildu — nové fotky by jinak vracely 404.
 * Přístup: proxy.ts pouští /uploads/ veřejně (náhodné názvy souborů, portál zákazníka je zobrazuje).
 */
const ROOT = path.join(process.cwd(), 'public', 'uploads');
const TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.heic': 'image/heic', '.avif': 'image/avif', '.mp4': 'video/mp4', '.mov': 'video/quicktime',
};

export async function GET(_req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: parts } = await ctx.params;
  const file = path.resolve(ROOT, ...parts.map(p => decodeURIComponent(p)));
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!file.startsWith(ROOT + path.sep) || !type) return new NextResponse('Nenalezeno', { status: 404 });
  try {
    const data = await fs.readFile(file);
    return new NextResponse(new Uint8Array(data), {
      headers: { 'Content-Type': type, 'Content-Length': String(data.length), 'Cache-Control': 'public, max-age=31536000, immutable' },
    });
  } catch {
    return new NextResponse('Nenalezeno', { status: 404 });
  }
}
