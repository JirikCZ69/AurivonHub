import prisma from '@/lib/prisma';

const ROLES = ['titulni', 'cifernik', 'strojek'];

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
