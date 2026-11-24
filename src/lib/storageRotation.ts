import fs from 'fs/promises';
import path from 'path';
import prisma from '@/lib/prisma';
import { workspaceBase } from '@/lib/workspace';

/**
 * Uvolnění místa po publikaci reelu. Maže JEN to, co patří publikovanému reelu a nikdo jiný to nepotřebuje:
 *  - originály a proxy natáčení, ze kterých je reel sestříhaný, pokud je nepoužívá jiný nepublikovaný reel,
 *  - v renders/ dočasné zvuky (.wav).
 * Hotová videa ostatních reelů, rozdělaná nahrávání a záznamy bez reelu zůstávají.
 */
export type CleanupAsset = { id: number; zakazka_id: number; typ: string; zaznam_id: number | null; natoceni_json: string | null; video_cesta: string | null };
type FileRow = { id: number; zaznam_id: number; stav: string; cesta: string; proxy_cesta: string | null };

export function recordingIdsOf(a: Pick<CleanupAsset, 'zaznam_id' | 'natoceni_json'>): number[] {
  if (a.natoceni_json) {
    try {
      const ids: unknown = JSON.parse(a.natoceni_json);
      if (Array.isArray(ids)) return ids.filter((x): x is number => Number.isInteger(x));
    } catch (err) {
      console.warn('[STORAGE ROTATION] Nečitelný seznam natáčení:', err);
    }
  }
  return a.zaznam_id ? [a.zaznam_id] : [];
}

/** Co se smí smazat (čistá funkce, testovaná). */
export function filesToDelete(asset: CleanupAsset, otherReels: CleanupAsset[], files: FileRow[]): FileRow[] {
  const mine = new Set(recordingIdsOf(asset));
  // Nepublikovaný reel bez určených natáčení může čerpat z kteréhokoli záznamu zakázky.
  if (otherReels.some(r => recordingIdsOf(r).length === 0)) return [];
  const needed = new Set(otherReels.flatMap(recordingIdsOf));
  return files.filter(f => mine.has(f.zaznam_id) && !needed.has(f.zaznam_id) && f.stav === 'READY');
}

export async function cleanupRawFootageAfterPublish(asset: CleanupAsset): Promise<{ freedBytes: number }> {
  if (asset.typ !== 'REEL' || !asset.video_cesta) return { freedBytes: 0 };
  const base = path.resolve(workspaceBase());
  let freedBytes = 0;
  const remove = async (file: string) => {
    const abs = path.resolve(file);
    const rel = path.relative(base, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return;
    try {
      const { size } = await fs.stat(/*turbopackIgnore: true*/ abs);
      await fs.unlink(/*turbopackIgnore: true*/ abs);
      freedBytes += size;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[STORAGE ROTATION] Soubor nejde smazat:', err);
    }
  };

  const mine = recordingIdsOf(asset);
  if (mine.length) {
    const select = { id: true, zakazka_id: true, typ: true, zaznam_id: true, natoceni_json: true, video_cesta: true } as const;
    const others = await prisma.marketingAsset.findMany({
      where: { zakazka_id: asset.zakazka_id, typ: 'REEL', id: { not: asset.id }, stav: { notIn: ['PUBLISHED', 'REJECTED'] } }, select,
    });
    const files = await prisma.zaznamSoubor.findMany({
      where: { zaznam_id: { in: mine } }, select: { id: true, zaznam_id: true, stav: true, cesta: true, proxy_cesta: true },
    });
    for (const f of filesToDelete(asset, others, files)) {
      await remove(f.cesta);
      if (f.proxy_cesta) await remove(f.proxy_cesta);
      await prisma.zaznamSoubor.update({ where: { id: f.id }, data: { stav: 'FAILED', chyba: 'Originál smazán po publikaci reelu (uvolnění místa).' } });
    }
  }

  const renders = path.dirname(path.resolve(asset.video_cesta));
  const prefix = path.basename(asset.video_cesta, path.extname(asset.video_cesta));
  const names = await fs.readdir(/*turbopackIgnore: true*/ renders).catch(() => [] as string[]);
  for (const n of names) if (n.startsWith(prefix) && /\.wav$/i.test(n)) await remove(path.join(renders, n));

  console.log(`[STORAGE ROTATION] Zakázka #${asset.zakazka_id}: uvolněno ${(freedBytes / 1048576).toFixed(1)} MB po publikaci.`);
  return { freedBytes };
}
