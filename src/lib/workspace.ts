import fs from 'fs';
import path from 'path';

/** Kořen pracovních složek zakázek. Rozložené na části kvůli Turbopack AST analýze. */
export const workspaceBase = () =>
  path.normalize(/*turbopackIgnore: true*/ process.env.AURIVON_WORKSPACE_ROOT || ['C:', 'Aurivon', 'Workspace'].join(path.sep));

/** ASCII slug bez diakritiky: „Prim Šupina" → „prim-supina". Nikdy neobsahuje oddělovače cest. */
export function orderSlug(znacka: string | null | undefined, model: string | null | undefined): string {
  return `${znacka || 'zakazka'}-${model || ''}`
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9_-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'zakazka';
}

/**
 * Složka zakázky `NNNN_slug`. Existující složka se hledá výhradně podle prefixu `NNNN_`
 * (dřív `includes(id)` — zakázka #1 tak „našla" složku 0014_…).
 */
export function orderFolder(order: { id: number; znacka: string | null; model: string | null }, create = false): string | null {
  const base = workspaceBase();
  const prefix = `${String(order.id).padStart(4, '0')}_`;
  if (fs.existsSync(/*turbopackIgnore: true*/ base)) {
    const match = fs.readdirSync(/*turbopackIgnore: true*/ base, { withFileTypes: true }).find(e => e.isDirectory() && e.name.startsWith(prefix));
    if (match) return path.join(/*turbopackIgnore: true*/ base, match.name);
  }
  if (!create) return null;
  const dir = path.join(/*turbopackIgnore: true*/ base, prefix + orderSlug(order.znacka, order.model));
  fs.mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
  return dir;
}
