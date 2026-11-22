import fs from 'fs';
import path from 'path';
import { workspaceBase } from '@/lib/workspace';

/**
 * Automatické pročištění disku po úspěšné publikaci Reelu na Instagram:
 * - Smaže těžká surová 4K videa v `footage/raw/` (která mají typicky 5-15 GB).
 * - Smaže dočasné proxy náhledy v `footage/proxy/`.
 * - V `renders/` smaže alternativní návrhy a wav soubory, ale bezpečně zachová:
 *   - Finální publikované video (asset.video_cesta)
 *   - Titulní náhledový snímek (asset.thumbnail_cesta)
 *   - Metadata k finálnímu videu (*_metadata.json)
 *   - Kontaktní list (contact_sheet_reel_0.png)
 */
export async function cleanupRawFootageAfterPublish(asset: {
  id: number;
  zakazka_id: number;
  typ: string;
  video_cesta?: string | null;
  thumbnail_cesta?: string | null;
}): Promise<{ freedBytes: number; orderDir: string | null }> {
  if (asset.typ !== 'REEL' || !asset.video_cesta) {
    return { freedBytes: 0, orderDir: null };
  }

  let freedBytes = 0;
  try {
    const wsBase = workspaceBase();
    const videoAbs = path.resolve(asset.video_cesta);
    const rendersDir = path.dirname(videoAbs);
    const orderDir = path.dirname(rendersDir);

    // Bezpečnostní pojistka: složka musí ležet uvnitř Workspace
    const relToWorkspace = path.relative(wsBase, orderDir);
    if (relToWorkspace.startsWith('..') || path.isAbsolute(relToWorkspace)) {
      return { freedBytes: 0, orderDir: null };
    }

    if (!fs.existsSync(/*turbopackIgnore: true*/ orderDir)) {
      return { freedBytes: 0, orderDir: null };
    }

    // 1. Smazání surových videí v footage/raw/
    const rawDir = path.join(/*turbopackIgnore: true*/ orderDir, 'footage', 'raw');
    if (fs.existsSync(/*turbopackIgnore: true*/ rawDir)) {
      const files = fs.readdirSync(/*turbopackIgnore: true*/ rawDir);
      for (const f of files) {
        const fp = path.join(/*turbopackIgnore: true*/ rawDir, f);
        try {
          const stat = fs.statSync(/*turbopackIgnore: true*/ fp);
          if (stat.isFile()) {
            freedBytes += stat.size;
            fs.unlinkSync(/*turbopackIgnore: true*/ fp);
          }
        } catch {}
      }
    }

    // 2. Smazání proxy videí v footage/proxy/
    const proxyDir = path.join(/*turbopackIgnore: true*/ orderDir, 'footage', 'proxy');
    if (fs.existsSync(/*turbopackIgnore: true*/ proxyDir)) {
      const files = fs.readdirSync(/*turbopackIgnore: true*/ proxyDir);
      for (const f of files) {
        const fp = path.join(/*turbopackIgnore: true*/ proxyDir, f);
        try {
          const stat = fs.statSync(/*turbopackIgnore: true*/ fp);
          if (stat.isFile()) {
            freedBytes += stat.size;
            fs.unlinkSync(/*turbopackIgnore: true*/ fp);
          }
        } catch {}
      }
    }

    // 3. Pročištění renders: ponechat pouze publikované video, cover, metadata a contact_sheet
    const keepNames = new Set<string>();
    keepNames.add(path.basename(videoAbs));
    if (asset.thumbnail_cesta) {
      keepNames.add(path.basename(asset.thumbnail_cesta));
    }
    const metaJson = videoAbs.replace(/\.mp4$/i, '_metadata.json');
    keepNames.add(path.basename(metaJson));
    keepNames.add('contact_sheet_reel_0.png');

    if (fs.existsSync(/*turbopackIgnore: true*/ rendersDir)) {
      const files = fs.readdirSync(/*turbopackIgnore: true*/ rendersDir);
      for (const f of files) {
        if (!keepNames.has(f)) {
          const fp = path.join(/*turbopackIgnore: true*/ rendersDir, f);
          try {
            const stat = fs.statSync(/*turbopackIgnore: true*/ fp);
            if (stat.isFile()) {
              freedBytes += stat.size;
              fs.unlinkSync(/*turbopackIgnore: true*/ fp);
            }
          } catch {}
        }
      }
    }

    const freedMb = (freedBytes / (1024 * 1024)).toFixed(1);
    console.log(`[STORAGE ROTATION] Úspěšně uvolněno ${freedMb} MB pro zakázku #${asset.zakazka_id} (${path.basename(orderDir)}) po publikaci na Instagram.`);
    return { freedBytes, orderDir };
  } catch (err) {
    console.error(`[STORAGE ROTATION ERROR] Selhalo čištění pro asset #${asset.id}:`, err);
    return { freedBytes, orderDir: null };
  }
}
