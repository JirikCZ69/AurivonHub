/**
 * Společná pravidla pro reel ze zakázky — používá je okno „Nový reel" i automatické návrhy,
 * takže automat nikdy nesáhne po natáčení, na kterém by střih spadl.
 */
import prisma from '@/lib/prisma';
import { generatePostCaption } from '@/lib/postCaption';
import { normalizePhase, phaseFromText, stagePhases } from '@/lib/servicePhases';

export type RecordingForUsability = {
  stav: string; analyza_stav: string | null; soubory: { stav: string }[]; _count: { znacky: number };
};

/** Jde z natáčení sestříhat reel? Když ne, proč — větou pro hodináře. */
export function recordingUsability(z: RecordingForUsability): { usable: boolean; reason: string | null } {
  const files = z.soubory;
  if (!files.some(f => f.stav === 'READY')) {
    if (files.some(f => ['UPLOADING', 'UPLOADED', 'PROCESSING'].includes(f.stav))) return { usable: false, reason: 'Video se ještě nahrává nebo připravuje.' };
    if (files.some(f => f.stav === 'FAILED')) return { usable: false, reason: 'Příprava videa selhala — nahrajte ho znovu v detailu zakázky.' };
    return { usable: false, reason: 'Chybí video z iPhonu — nahrajte ho přes iPhone Drop.' };
  }
  if (z._count.znacky === 0) return { usable: false, reason: 'Nemá značky ze Studia (pedál / tlačítko), střih neví, kde je akce.' };
  if (z.analyza_stav === 'RUNNING') return { usable: false, reason: 'AI právě prochází video — za pár minut to půjde.' };
  return { usable: true, reason: null };
}

/** Natáčení zakázky, ze kterých jde reel sestříhat (v pořadí natáčení). */
export async function usableRecordingIds(orderId: number): Promise<{ usable: number[]; waiting: number }> {
  const zaznamy = await prisma.zaznam.findMany({
    where: { zakazka_id: orderId },
    select: { id: true, stav: true, analyza_stav: true, soubory: { select: { stav: true } }, _count: { select: { znacky: true } } },
    orderBy: [{ zacatek: 'asc' }, { id: 'asc' }],
  });
  const usable = zaznamy.filter(z => recordingUsability(z).usable).map(z => z.id);
  // „čeká" = video se ještě nahrává / připravuje nebo AI zrovna analyzuje — za chvíli půjde použít
  const waiting = zaznamy.filter(z => {
    const r = recordingUsability(z);
    return !r.usable && (r.reason?.startsWith('Video se ještě') || r.reason?.startsWith('AI právě'));
  }).length;
  return { usable, waiting };
}

/**
 * Popisek pro reel, který ještě nemá video: fakta zakázky, názvy natáčení a etapy servisu z popisu videí
 * (jen etapy — jednotlivé kroky ověří až střih podle snímků). Nic neukládá.
 */
export async function reelCaptionPreview(orderId: number, recordingIds: number[], prompt = '') {
  const order = await prisma.zakazka.findUnique({ where: { id: orderId }, include: { dily: { include: { dil: true } } } });
  if (!order) throw new Error('Zakázka nenalezena');
  const recs = await prisma.zaznam.findMany({ where: { id: { in: recordingIds }, zakazka_id: orderId }, select: { nazev: true, analyza_json: true } });
  const phases = recs.flatMap(r => {
    try {
      const tl = (JSON.parse(r.analyza_json || '{}').timeline ?? []) as { faze?: string; co?: string }[];
      return tl.map(s => normalizePhase(s.faze) ?? phaseFromText(s.co));
    } catch { return []; }
  });
  return generatePostCaption(order, {
    type: 'REEL', phases: stagePhases(phases), sessions: recs.map(r => r.nazev || '').filter(Boolean), prompt,
  });
}
