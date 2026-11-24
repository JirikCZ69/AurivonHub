import prisma from '@/lib/prisma';
import fs from 'fs';
import path from 'path';
import { workspaceBase } from '@/lib/workspace';

export interface RecoveryReport {
  recoveredAssets: number;
  cleanedTempFiles: number;
  details: string[];
  timestamp: string;
}

export async function runStartupSweeper(workspacePath = workspaceBase()): Promise<RecoveryReport> {
  const details: string[] = [];
  let recoveredAssets = 0;
  let cleanedTempFiles = 0;

  console.log('[SWEEPER] Starting Aurivon Hub Crash Recovery & Startup Sweeper...');

  try {
    // 1. Recover orphaned marketing tasks stuck in PROCESSING
    const orphanedAssets = await prisma.marketingAsset.findMany({
      where: {
        stav: {
          in: ['PROCESSING', 'RENDERING']
        }
      }
    });

    for (const asset of orphanedAssets) {
      await prisma.marketingAsset.update({
        where: { id: asset.id },
        data: {
          stav: 'PENDING', // Reset to PENDING so it can be re-run
          chyba_zprava: 'Úloha byla přerušena pádem/restartem serveru. Automaticky obnoveno na PENDING.'
        }
      });

      // Log recovery event
      await prisma.orderEvent.create({
        data: {
          zakazka_id: asset.zakazka_id,
          typ: 'CRASH_RECOVERY',
          payload: JSON.stringify({
            assetId: asset.id,
            action: 'RESET_TO_PENDING',
            reason: 'Server startup sweeper recovered orphaned job'
          })
        }
      }).catch(() => {});

      recoveredAssets++;
      details.push(`Recovered asset #${asset.id} for order #${asset.zakazka_id} from ${asset.stav} -> PENDING`);
    }

    // 1b. Publikace přerušená restartem: PUBLISHING → FAILED. Meta kontejner (meta_media_id)
    // zůstává uložen, takže opakovaný pokus video znovu nenahrává (idempotence, PRD §8.2).
    const stuckPublishing = await prisma.marketingAsset.findMany({ where: { stav: 'PUBLISHING' } });
    for (const asset of stuckPublishing) {
      await prisma.marketingAsset.update({
        where: { id: asset.id },
        data: { stav: 'FAILED', chyba_zprava: 'Publikace byla přerušena restartem serveru. Zkontrolujte Instagram a případně publikujte znovu.' },
      });
      recoveredAssets++;
      details.push(`Asset #${asset.id}: PUBLISHING -> FAILED (přerušená publikace)`);
      // Zapsat jako selhanou publikaci, ať ji Hub ukáže v liště nahoře (lib/publishAlerts).
      await prisma.orderEvent.create({ data: { zakazka_id: asset.zakazka_id, typ: 'PUBLISH_FAILED', payload: JSON.stringify({ assetId: asset.id, error: 'Přerušeno restartem', interrupted: true }) } }).catch(() => null);
    }

    // 2. Scan Workspace directory for orphaned .tmp files older than 2 hours
    if (fs.existsSync(/*turbopackIgnore: true*/ workspacePath)) {
      const now = Date.now();
      const twoHoursAgo = now - 2 * 60 * 60 * 1000;

      const cleanTmpFilesRecursively = (dir: string) => {
        try {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              cleanTmpFilesRecursively(fullPath);
            } else if (entry.isFile()) {
              if (entry.name.endsWith('.tmp') || entry.name.endsWith('.part')) {
                const stat = fs.statSync(fullPath);
                if (stat.mtimeMs < twoHoursAgo) {
                  fs.unlinkSync(fullPath);
                  cleanedTempFiles++;
                  details.push(`Purged orphaned temporary file: ${entry.name}`);
                }
              }
            }
          }
        } catch (e) {
          console.warn(`[SWEEPER] Directory scan notice for ${dir}:`, e);
        }
      };

      cleanTmpFilesRecursively(workspacePath);
    }

    console.log(`[SWEEPER] Completed. Recovered assets: ${recoveredAssets}, Purged temp files: ${cleanedTempFiles}`);

  } catch (err) {
    console.error('[SWEEPER ERROR] Failed during crash recovery sweep:', err);
    details.push(`Error: ${err instanceof Error ? err.message : String(err)}`);
  }

  return {
    recoveredAssets,
    cleanedTempFiles,
    details,
    timestamp: new Date().toISOString()
  };
}
