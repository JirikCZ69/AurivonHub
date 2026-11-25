import prisma from '@/lib/prisma';

const ROLES = ['titulni', 'cifernik', 'strojek'];

const locks = new Map<number, Promise<unknown>>();
/** Fotky jedné zakázky se ukládají po sobě: souběžné nahrání nepřekročí limit ani nerozbije pořadí. */
export function withPhotoLock<T>(orderId: number, fn: () => Promise<T>): Promise<T> {
  const next = (locks.get(orderId) ?? Promise.resolve()).catch(() => {}).then(fn);
  locks.set(orderId, next);
  return next.finally(() => { if (locks.get(orderId) === next) locks.delete(orderId); });
}

/**
 * Pořadí a role pro další fotku zakázky. Pořadí navazuje na nejvyšší (po smazání fotky by počet kolidoval
 * s existujícím), první tři fotky dostanou roli, pokud ji už nemá jiná.
 */
export async function nextPhotoSlot(orderId: number): Promise<{ orderIndex: number; typ: string }> {
  const photos = await prisma.fotka.findMany({ where: { zakazka_id: orderId }, select: { orderIndex: true, typ: true } });
  const role = ROLES[photos.length];
  return {
    orderIndex: photos.reduce((max, p) => Math.max(max, p.orderIndex), -1) + 1,
    typ: role && !photos.some(p => p.typ === role) ? role : 'detail',
  };
}
