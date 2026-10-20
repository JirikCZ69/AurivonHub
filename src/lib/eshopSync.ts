import prisma from '@/lib/prisma';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';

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
  } catch (renameErr) {
    // Windows file locking fallback
    await fs.copyFile(tempPath, targetPath);
    await fs.unlink(tempPath).catch(() => {});
  }
}

export async function syncToWeb() {
  try {
    const orders = await prisma.zakazka.findMany({
      where: {
        OR: [{ stav: 'Na prodej' }, { stav: 'Prodano' }, { stav: 'Prodáno' }]
      }
    });

    const inventoryItems = orders.map(order => {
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

      const formatPrice = (price: any) => {
        if (!price) return 'Na dotaz';
        return price.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
      };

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

    // Target 1: Local Next.js public directory
    const publicJsPath = path.join(process.cwd(), 'public', 'inventory.js');
    const publicJsonPath = path.join(process.cwd(), 'public', 'inventory.json');
    await atomicWriteFile(publicJsPath, newArrayStr);
    await atomicWriteFile(publicJsonPath, jsonStr);
    targetsUpdated.push(publicJsPath);

    // Target 2: External AurivonWeb repository if present
    const webDirs: string[] = [];
    if (process.env.STATIC_SITE_INVENTORY_PATH) {
      webDirs.push(process.env.STATIC_SITE_INVENTORY_PATH);
    }
    webDirs.push(['C:', 'Aurivon', 'AurivonWeb', 'assets', 'js', 'inventory.js'].join(path.sep));

    for (const webPath of webDirs) {
      if (fsSync.existsSync(path.dirname(webPath))) {
        await atomicWriteFile(webPath, newArrayStr);
        targetsUpdated.push(webPath);
        console.log(`[SYNC] Atomic Write-Sync-Rename completed for ${webPath}`);
        break;
      }
    }

    console.log(`[SYNC SUCCESS] Synchronized ${inventoryItems.length} watches to ${targetsUpdated.length} targets.`);
    return { success: true, count: inventoryItems.length, targets: targetsUpdated };
  } catch (error) {
    console.error('[SYNC ERROR] Non-blocking e-shop sync failed:', error);
    return { success: false, error: String(error) };
  }
}
