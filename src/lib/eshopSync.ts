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

const formatPrice = (price: number | null) =>
  price ? Math.round(price).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : 'Na dotaz';

/**
 * Mapování stavu zakázky na 5fázový klientský proces (1–5)
 * 1 = Příjem
 * 2 = Diagnostika
 * 3 = Servis (Opravuje se)
 * 4 = Seřizování
 * 5 = Dokončeno (Hotovo / Na prodej / Prodáno)
 */
function mapOrderStateToStep(stav: string | null | undefined): { step: number; label: string } {
  const s = (stav || '').trim().toLowerCase();
  if (s.includes('přij') || s.includes('prij')) return { step: 1, label: 'Příjem' };
  if (s.includes('diagnos')) return { step: 2, label: 'Diagnostika' };
  if (s.includes('oprav') || s.includes('servis')) return { step: 3, label: 'Servis' };
  if (s.includes('seřiz') || s.includes('seriz') || s.includes('test')) return { step: 4, label: 'Seřizování' };
  if (s.includes('odevzd')) return { step: 5, label: 'Odevzdáno' };
  if (s.includes('hotov') || s.includes('dokonč') || s.includes('dokonc') || s.includes('prodej') || s.includes('prodan')) {
    return { step: 5, label: 'Dokončeno' };
  }
  return { step: 1, label: 'Příjem' };
}

/**
 * Parsování naměřených dat z Timegrapheru a výpočet průměrných metrik
 */
function parseTimegrapherData(source: string | null | undefined) {
  if (!source) return null;
  let tg: Record<string, { d?: unknown; a?: unknown; b?: unknown }>;
  try {
    tg = JSON.parse(source);
  } catch {
    return null;
  }
  if (!tg || typeof tg !== 'object') return null;

  const num = (v: unknown): number | null => {
    const s = String(v ?? '').replace(',', '.').replace(/[^\d.-]/g, '').trim();
    if (!s) return null;
    const n = parseFloat(s);
    return isNaN(n) ? null : n;
  };

  const readings: { pos: string; d: number | null; a: number | null; b: number | null }[] = [];
  for (const [pos, val] of Object.entries(tg)) {
    if (!val || typeof val !== 'object') continue;
    const d = num(val.d);
    const a = num(val.a);
    const b = num(val.b);
    if (d !== null || a !== null || b !== null) {
      readings.push({ pos: pos.toUpperCase(), d, a, b });
    }
  }

  if (readings.length === 0) return null;

  const avg = (k: 'd' | 'a' | 'b') => {
    const vals = readings.map(r => r[k]).filter((v): v is number => v !== null);
    return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
  };

  return {
    rate: avg('d'),
    amplitude: avg('a'),
    beatError: avg('b'),
    positionsCount: readings.length,
    readings,
  };
}

export async function syncToWeb(opts: { onlyIfChanged?: boolean } = {}) {
  try {
    const targetsUpdated: string[] = [];
    const web = resolveWebTargets();

    // ─────────────────────────────────────────────────────────────
    // 1. Nabídka hodinek do e-shopu (inventory.js & inventory.json)
    // ─────────────────────────────────────────────────────────────
    const saleOrders = await prisma.zakazka.findMany({
      where: { stav: { in: ['Na prodej', 'Prodano', 'Prodáno'] } },
      include: {
        fotky: {
          orderBy: { orderIndex: 'asc' },
        },
      },
      orderBy: { id: 'asc' },
    });

    const watchImgDir = web ? path.join(web.root, 'assets', 'img', 'watches') : null;

    const inventoryItems = saleOrders.map(withCustomerTexts).map((order) => {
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
        const cover = photos.find(f => f.typ === 'titulni') || photos[0];
        const hubPhotoPath = path.join(process.cwd(), 'public', ...cover.url_cesta.replace(/^[/\\]+/, '').split(/[/\\]/));
        const webFilename = `watch_${order.id}.jpg`;
        const webPhotoPath = path.join(watchImgDir, webFilename);

        if (fsSync.existsSync(hubPhotoPath)) {
          try {
            const needCopy = !fsSync.existsSync(webPhotoPath) || fsSync.statSync(hubPhotoPath).size !== fsSync.statSync(webPhotoPath).size;
            if (needCopy) {
              fsSync.copyFileSync(hubPhotoPath, webPhotoPath);
            }
            imageList.push(`assets/img/watches/${webFilename}?v=20261123v13`);
          } catch (err) {
            console.warn(`[SYNC] Failed to copy photo ${hubPhotoPath} to ${webPhotoPath}:`, err);
          }
        }
      }

      if (imageList.length === 0) {
        imageList.push(`assets/img/watches/watch_${order.id}.jpg?v=20261123v13`);
      }

      const defaultYears: Record<number, string> = {
        8: '1973',
        9: 'cca 1978',
        10: 'cca 1962',
        20: 'cca 1955',
        21: 'cca 1970',
      };
      const year = (order as any).eshop_rok || defaultYears[order.id] || '';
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
        image: imageList[0],
        images: [imageList[0]],
        desc_en: order.eshop_popis_en || '',
        desc_cs: order.eshop_popis_cs || '',
        specs: {
          Movement: cleanMovement || order.kalibr || '',
          Case: order.eshop_velikost || '',
          Dial: order.eshop_cifernik_cs || '',
          Year: year,
          Condition: order.eshop_kondice_cs || '',
          Serial: order.serial_number || '',
        },
      };
    });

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
    // 2. Bezpečný přehled zákaznických zakázek pro sledování (tracking_data.js & tracking.json)
    // Flipy (prodej z ateliéru) sledování nemají — pouze klientské servisy.
    // Bez interních financí, nákupních cen, marží či zisků.
    // ─────────────────────────────────────────────────────────────
    const clientOrders = await prisma.zakazka.findMany({
      where: {
        AND: [
          { typ_zakazky: { not: 'Flip' } },
          { NOT: { zakaznik: { jmeno: 'Interní Flip' } } },
        ],
      },
      include: {
        zakaznik: true,
        fotky: {
          orderBy: { orderIndex: 'asc' },
          select: { id: true, url_cesta: true, typ: true, orderIndex: true },
        },
      },
      orderBy: { id: 'desc' },
    });

    const trackingItems = clientOrders.map(withCustomerTexts).map((order) => {
      const stepInfo = mapOrderStateToStep(order.stav);
      const tg = parseTimegrapherData(order.timegrapher_out) || parseTimegrapherData(order.timegrapher_in);

      // Klientské fotky: pokud jsou v DB, použijeme je; pokud ne, zkontrolujeme watch_<id>.jpg
      const photos = order.fotky.map((f) => ({
        id: f.id,
        url: f.url_cesta,
        type: f.typ || 'detail',
        orderIndex: f.orderIndex,
      }));

      // Pokud nejsou fotky v tabulce Fotka, ale existuje katalogová fotka
      if (photos.length === 0) {
        const watchImgRel = `assets/img/watches/watch_${order.id}.jpg`;
        const watchImgAbs = web ? path.join(web.root, watchImgRel) : null;
        if (watchImgAbs && fsSync.existsSync(watchImgAbs)) {
          photos.push({
            id: 0,
            url: watchImgRel,
            type: 'titulni',
            orderIndex: 0,
          });
        }
      }

      // Bezpečné jméno zákazníka (nepropouští interní systémové flipy jako reálného klienta)
      let clientName = order.zakaznik?.jmeno?.trim() || '';
      if (clientName === 'Interní Flip') {
        clientName = 'Aurivon Atelier';
      }

      return {
        token: order.trackingToken || '',
        id: order.id,
        orderId: order.id,
        brand: order.znacka || '',
        model: order.model || '',
        status: order.stav,
        step: stepInfo.step,
        stepLabel: stepInfo.label,
        client: clientName,
        clientName: clientName,
        timegrapher: tg,
        photos: photos,
        receivedAt: order.prijato_kdy ? order.prijato_kdy.toISOString() : null,
        completedAt: order.dokonceno_kdy ? order.dokonceno_kdy.toISOString() : null,
        deadline: order.deadline ? order.deadline.toISOString() : null,
        hasProtocol: stepInfo.step === 5,
        protocolUrl: stepInfo.step === 5 ? `/api/track/${order.trackingToken}/protocol` : null,
        specs: {
          caliber: order.kalibr || '',
          caseMaterial: order.material_pouzdra || '',
          serialNumber: order.serial_number || '',
        },
      };
    });

    const trackingJsonStr = JSON.stringify(trackingItems, null, 2);
    const trackingJsStr =
      'const TRACKING_DATA = ' +
      trackingJsonStr +
      ';\nif (typeof module !== "undefined") { module.exports = TRACKING_DATA; }\n';

    // Target 2A: Local Next.js public directory
    const publicTrackingJs = path.join(process.cwd(), 'public', 'tracking_data.js');
    const publicTrackingJson = path.join(process.cwd(), 'public', 'tracking.json');
    await atomicWriteFile(publicTrackingJs, trackingJsStr);
    await atomicWriteFile(publicTrackingJson, trackingJsonStr + '\n');
    targetsUpdated.push(publicTrackingJs, publicTrackingJson);

    // Target 2B: External AurivonWeb repository
    if (web) {
      await atomicWriteFile(web.trackingDataJs, trackingJsStr);
      await atomicWriteFile(web.trackingJson, trackingJsonStr + '\n');
      await atomicWriteFile(web.trackingJs, trackingJsStr);
      targetsUpdated.push(web.trackingDataJs, web.trackingJson, web.trackingJs);
    } else {
      console.warn('[SYNC] AurivonWeb nenalezen — tracking data nebyla aktualizována na webu.');
    }

    console.log(
      `[SYNC SUCCESS] Synchronized ${inventoryItems.length} inventory items and ${trackingItems.length} tracking orders to ${targetsUpdated.length} targets.`
    );
    return {
      success: true,
      inventoryCount: inventoryItems.length,
      trackingCount: trackingItems.length,
      targets: targetsUpdated,
    };
  } catch (error) {
    console.error('[SYNC ERROR] Non-blocking sync failed:', error);
    return { success: false, error: String(error) };
  }
}
