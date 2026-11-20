import prisma from '@/lib/prisma';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import { withCustomerTexts } from '@/lib/customerTexts';

/**
 * Executes atomic Write-Sync-Rename to prevent half-written / corrupted files during concurrent reads
 */
async function atomicWriteFile(targetPath: string, content: string): Promise<void> {
  const targetDir = path.dirname(targetPath);
  await fs.mkdir(targetDir, { recursive: true });

  const tempPath = `${targetPath}.tmp.${Date.now()}`;
  const backupPath = `${targetPath}.bak`;

  // 1. Write to temp file
  await fs.writeFile(tempPath, content, 'utf-8');

  // 2. Backup existing file if present
  if (fsSync.existsSync(targetPath)) {
    try {
      await fs.copyFile(targetPath, backupPath);
    } catch {
      // Backup failed non-fatally
    }
  }

  // 3. Atomic rename with Windows fallback
  try {
    await fs.rename(tempPath, targetPath);
  } catch {
    // Windows file locking fallback
    await fs.copyFile(tempPath, targetPath);
    await fs.unlink(tempPath).catch(() => {});
  }
}

// Rozložené na části: Turbopack by jinak cestu staticky trasoval jako asset a build by spadl.
const DEFAULT_WEB_ROOT = ['C:', 'Aurivon', 'AurivonWeb'].join(path.sep);

/**
 * Cílové soubory katalogu AurivonWeb. STATIC_SITE_INVENTORY_PATH může ukazovat na
 * inventory.js i inventory.json — z něj se odvodí kořen webu. Vždy zapisujeme OBA soubory:
 *   assets/js/inventory.js    (načítá index.html)
 *   assets/data/inventory.json (strojově čitelná kopie, požadavek PRD)
 */
function resolveWebTargets(): { js: string; json: string } | null {
  const configured = process.env.STATIC_SITE_INVENTORY_PATH;
  let root = DEFAULT_WEB_ROOT;
  if (configured) {
    const norm = path.normalize(/*turbopackIgnore: true*/ configured);
    const idx = norm.toLowerCase().lastIndexOf(`${path.sep}assets${path.sep}`);
    root = idx >= 0 ? norm.slice(0, idx) : path.dirname(norm);
  }
  if (!fsSync.existsSync(/*turbopackIgnore: true*/ path.join(root, 'assets'))) return null;
  return {
    js: path.join(root, 'assets', 'js', 'inventory.js'),
    json: path.join(root, 'assets', 'data', 'inventory.json'),
  };
}

const formatPrice = (price: number | null) =>
  price ? Math.round(price).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : 'Na dotaz';

export async function syncToWeb(opts: { onlyIfChanged?: boolean } = {}) {
  try {
    const orders = await prisma.zakazka.findMany({
      where: { stav: { in: ['Na prodej', 'Prodano', 'Prodáno'] } },
      orderBy: { id: 'asc' },
    });

    // Texty opravené AI (diakritika, velká písmena) — viz lib/customerTexts.ts; bez nich originál.
    const inventoryItems = orders.map(withCustomerTexts).map(order => {
      const isSold = order.stav === 'Prodano' || order.stav === 'Prodáno';
      const status = isSold ? 'sold' : 'for_sale';
      
      let badge = null;
      if (!isSold) {
        const now = new Date();
        const publishedDate = order.eshop_publikovano_kdy ? new Date(order.eshop_publikovano_kdy) : now;
        const diffDays = Math.ceil(Math.abs(now.getTime() - publishedDate.getTime()) / (1000 * 60 * 60 * 24)); 
        if (diffDays <= 7) badge = 'new';
        else if (order.eshop_vybrane) badge = 'featured';
      }

      return {
        id: order.id,
        brand: order.znacka || '',
        brandLabel: order.znacka || '',
        name: `${order.znacka || ''} ${order.model || ''}`.trim(),
        year: '',
        price: formatPrice(order.cena_odhad),
        currency: 'CZK',
        condition: order.eshop_kondice_en || '',
        status: status,
        badge: badge,
        image: `assets/img/watches/watch_${order.id}.jpg`,
        desc_en: order.eshop_popis_en || '',
        desc_cs: order.eshop_popis_cs || '',
        specs: {
          Movement: order.kalibr || '',
          Case: order.eshop_velikost || '',
          Dial: order.eshop_cifernik_cs || '',
          Condition: order.eshop_kondice_cs || '',
          Serial: order.serial_number || ''
        }
      };
    });

    const jsonStr = JSON.stringify(inventoryItems, null, 2);
    const newArrayStr = 'const INVENTORY_DATA = ' + jsonStr + ';\nif (typeof module !== "undefined") { module.exports = INVENTORY_DATA; }\n';
    
    const targetsUpdated: string[] = [];

    // Hodinová kontrola: když se katalog nezměnil (žádný štítek nevypršel), nic se nepřepisuje.
    const publicJsonPathCheck = path.join(process.cwd(), 'public', 'inventory.json');
    if (opts.onlyIfChanged && fsSync.existsSync(publicJsonPathCheck) && (await fs.readFile(publicJsonPathCheck, 'utf-8')) === jsonStr) {
      return { success: true, count: inventoryItems.length, targets: [], unchanged: true };
    }

    // Target 1: Local Next.js public directory
    const publicJsPath = path.join(process.cwd(), 'public', 'inventory.js');
    const publicJsonPath = path.join(process.cwd(), 'public', 'inventory.json');
    await atomicWriteFile(publicJsPath, newArrayStr);
    await atomicWriteFile(publicJsonPath, jsonStr);
    targetsUpdated.push(publicJsPath);

    // Target 2: External AurivonWeb repository (JS i JSON, aby se nikdy nerozešly)
    const web = resolveWebTargets();
    if (web) {
      await atomicWriteFile(web.js, newArrayStr);
      await atomicWriteFile(web.json, jsonStr + '\n');
      targetsUpdated.push(web.js, web.json);
    } else {
      console.warn('[SYNC] AurivonWeb nenalezen — katalog webu nebyl aktualizován.');
    }

    console.log(`[SYNC SUCCESS] Synchronized ${inventoryItems.length} watches to ${targetsUpdated.length} targets.`);
    return { success: true, count: inventoryItems.length, targets: targetsUpdated };
  } catch (error) {
    console.error('[SYNC ERROR] Non-blocking e-shop sync failed:', error);
    return { success: false, error: String(error) };
  }
}
