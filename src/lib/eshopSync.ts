import prisma from '@/lib/prisma';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import sharp from 'sharp';
import { withCustomerTexts } from '@/lib/customerTexts';

/**
 * Executes atomic Write-Sync-Rename to prevent half-written / corrupted files during concurrent reads
 */
async function atomicWriteFile(targetPath: string, content: string): Promise<void> {
  const targetDir = path.dirname(targetPath);
  await fs.mkdir(targetDir, { recursive: true });

  const tempPath = `${targetPath}.tmp.${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

  // 1. Write to temp file
  await fs.writeFile(tempPath, content, 'utf-8');

  // 2. Atomic rename with Windows fallback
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

interface WebTargets {
  root: string;
  inventoryJs: string;
  inventoryJson: string;
  trackingDataJs: string;
  trackingJson: string;
  trackingJs: string;
}

/**
 * Cílové soubory katalogu a trackingu AurivonWeb.
 */
function resolveWebTargets(): WebTargets | null {
  const configured = process.env.STATIC_SITE_INVENTORY_PATH;
  let root = DEFAULT_WEB_ROOT;
  if (configured) {
    const norm = path.normalize(/*turbopackIgnore: true*/ configured);
    const idx = norm.toLowerCase().lastIndexOf(`${path.sep}assets${path.sep}`);
    root = idx >= 0 ? norm.slice(0, idx) : path.dirname(norm);
  }
  if (!fsSync.existsSync(/*turbopackIgnore: true*/ path.join(root, 'assets'))) return null;
  return {
    root,
    inventoryJs: path.join(root, 'assets', 'js', 'inventory.js'),
    inventoryJson: path.join(root, 'assets', 'data', 'inventory.json'),
    trackingDataJs: path.join(root, 'assets', 'data', 'tracking_data.js'),
    trackingJson: path.join(root, 'assets', 'data', 'tracking.json'),
    trackingJs: path.join(root, 'assets', 'js', 'tracking_data.js'),
  };
}

/** Roky u starších zakázek, které nemají vyplněné eshop_rok (Hub pro něj nemá pole). */
const LEGACY_YEARS: Record<number, string> = { 8: '1973', 9: 'cca 1978', 10: 'cca 1962', 20: 'cca 1955', 21: 'cca 1970' };

const formatPrice = (price: number | null) =>
  price ? Math.round(price).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : 'Na dotaz';

/**
 * Kopie fotky pro veřejný web: bez EXIF (telefon do něj zapisuje GPS polohu), natočená podle orientace,
 * nejvýš 2400 px kvůli lupě. Vyrobí se jen když chybí, změnil se originál, nebo stará kopie ještě EXIF má.
 * Vrací značku verze do adresy, nebo null, když fotka pro web není.
 */
export async function publishWebPhoto(source: string, target: string): Promise<string | null> {
  const src = await fs.stat(/*turbopackIgnore: true*/ source).catch(() => null);
  const version = src ? `${Math.round(src.mtimeMs).toString(36)}${src.size.toString(36)}` : null;
  const mark = `${target}.src`;
  if (src && version) {
    const done = await fs.readFile(/*turbopackIgnore: true*/ mark, 'utf-8').catch(() => '');
    if (done !== version || !fsSync.existsSync(/*turbopackIgnore: true*/ target)) {
      const jpeg = await sharp(source).rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
      const temp = `${target}.tmp`;
      await fs.writeFile(/*turbopackIgnore: true*/ temp, jpeg);
      await fs.rename(/*turbopackIgnore: true*/ temp, target);
      await fs.writeFile(/*turbopackIgnore: true*/ mark, version);
    }
    return version;
  }
  const old = await fs.stat(/*turbopackIgnore: true*/ target).catch(() => null);
  return old ? Math.round(old.mtimeMs).toString(36) : null;
}

// Souběžné synchronizace: běží jedna, požadavky během ní se sloučí do jedné další (poslední stav vždy vyhraje).
type SyncResult = { success: true; inventoryCount: number; targets: string[] } | { success: false; error: string };
let running: Promise<SyncResult> | null = null;
let queued: Promise<SyncResult> | null = null;

export function syncToWeb(): Promise<SyncResult> {
  if (!running) {
    running = runSync().finally(() => { running = null; });
    return running;
  }
  queued ??= running.then(() => { queued = null; return syncToWeb(); });
  return queued;
}

async function runSync(): Promise<SyncResult> {
  try {
    const targetsUpdated: string[] = [];
    const web = resolveWebTargets();

    // ─────────────────────────────────────────────────────────────
    // 1. Nabídka hodinek do e-shopu (inventory.js & inventory.json)
    // ─────────────────────────────────────────────────────────────
    const saleOrders = await prisma.zakazka.findMany({
      // Prodané jen ty, které už v katalogu byly: zpětně zapsané prodeje zůstávají jen v Hubu.
      where: { OR: [{ stav: 'Na prodej' }, { stav: { in: ['Prodano', 'Prodáno'] }, eshop_publikovano_kdy: { not: null } }] },
      include: {
        fotky: {
          orderBy: { orderIndex: 'asc' },
        },
      },
      orderBy: { id: 'asc' },
    });

    const watchImgDir = web ? path.join(web.root, 'assets', 'img', 'watches') : null;

    const inventoryItems = await Promise.all(saleOrders.map(withCustomerTexts).map(async (order) => {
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

      // Fotky hodinek: synchronizace 1 hlavní fotky do AurivonWeb
      const photos = order.fotky || [];
      const imageList: string[] = [];

      if (photos.length > 0 && watchImgDir) {
        // HEIC prohlížeče ani knihovna na obrázky neotevřou, na web jde nejbližší jiná fotka.
        const usable = photos.filter(f => !/\.hei[cf]$/i.test(f.url_cesta));
        const cover = usable.find(f => f.typ === 'titulni') || usable[0] || photos[0];
        const hubPhotoPath = path.join(process.cwd(), 'public', ...cover.url_cesta.replace(/^[/\\]+/, '').split(/[/\\]/));
        const webFilename = `watch_${order.id}.jpg`;
        const webPhotoPath = path.join(watchImgDir, webFilename);

        try {
          const version = await publishWebPhoto(hubPhotoPath, webPhotoPath);
          if (version) imageList.push(`assets/img/watches/${webFilename}?v=${version}`);
        } catch (err) {
          console.warn(`[SYNC] Fotka ${webFilename} se nepřipravila:`, err);
        }
      }

      // Dřívější katalogová fotka (zakázka bez fotek v Hubu).
      const oldPhoto = watchImgDir ? path.join(watchImgDir, `watch_${order.id}.jpg`) : null;
      if (imageList.length === 0 && oldPhoto && fsSync.existsSync(oldPhoto)) {
        imageList.push(`assets/img/watches/watch_${order.id}.jpg?v=${Math.round(fsSync.statSync(oldPhoto).mtimeMs).toString(36)}`);
      }

      const year = order.eshop_rok || LEGACY_YEARS[order.id] || '';
      const watchName = (order.znacka && order.model && (order.model.toLowerCase().startsWith(order.znacka.toLowerCase()) || order.model.toLowerCase().startsWith('king seiko')))
        ? order.model
        : `${order.znacka || ''} ${order.model || ''}`.trim();

      const cleanMovement = (order.kalibr || '').replace(/\s*\([^)]*\)/g, '').trim();

      return {
        id: order.id,
        brand: order.znacka || '',
        brandLabel: order.znacka || '',
        name: watchName,
        year: year,
        price: formatPrice(order.cena_odhad),
        currency: 'CZK',
        condition: order.eshop_kondice_en || '',
        status: status,
        badge: badge,
        image: imageList[0] ?? null,
        images: imageList,
        desc_en: order.eshop_popis_en || '',
        desc_cs: order.eshop_popis_cs || '',
        specs: {
          Movement: cleanMovement || order.kalibr || '',
          Case: order.eshop_velikost || '',
          Dial: order.eshop_cifernik_cs || '',
          Year: year,
          Condition: order.eshop_kondice_cs || '',
          // Výrobní číslo se nezveřejňuje (padělky, podvodné inzeráty).
        },
      };
    }));

    const inventoryJsonStr = JSON.stringify(inventoryItems, null, 2);
    const inventoryJsStr =
      'const INVENTORY_DATA = ' +
      inventoryJsonStr +
      ';\nif (typeof module !== "undefined") { module.exports = INVENTORY_DATA; }\n';

    // Target 1A: Local Next.js public directory
    const publicInventoryJs = path.join(process.cwd(), 'public', 'inventory.js');
    const publicInventoryJson = path.join(process.cwd(), 'public', 'inventory.json');
    await atomicWriteFile(publicInventoryJs, inventoryJsStr);
    await atomicWriteFile(publicInventoryJson, inventoryJsonStr + '\n');
    targetsUpdated.push(publicInventoryJs, publicInventoryJson);

    // Target 1B: External AurivonWeb repository
    if (web) {
      await atomicWriteFile(web.inventoryJs, inventoryJsStr);
      await atomicWriteFile(web.inventoryJson, inventoryJsonStr + '\n');
      targetsUpdated.push(web.inventoryJs, web.inventoryJson);
    }

    // ─────────────────────────────────────────────────────────────
    // 2. Sledování zakázek se na Web NEEXPORTUJE: statický soubor je veřejný a prozradil by jména
    //    a tokeny všech zákazníků. Zákazník vidí svou zakázku jen přes /track/<token> v Hubu.
    //    Soubory z dřívějších verzí se při každé synchronizaci odstraní.
    // ─────────────────────────────────────────────────────────────
    const legacyTracking = [
      path.join(process.cwd(), 'public', 'tracking_data.js'),
      path.join(process.cwd(), 'public', 'tracking.json'),
      ...(web ? [web.trackingDataJs, web.trackingJson, web.trackingJs] : []),
    ];
    for (const file of legacyTracking) await fs.rm(/*turbopackIgnore: true*/ file, { force: true });

    console.log(
      `[SYNC SUCCESS] Synchronized ${inventoryItems.length} inventory items to ${targetsUpdated.length} targets.`
    );
    return {
      success: true,
      inventoryCount: inventoryItems.length,
      targets: targetsUpdated,
    };
  } catch (error) {
    console.error('[SYNC ERROR] Non-blocking sync failed:', error);
    return { success: false, error: String(error) };
  }
}
