import prisma from '@/lib/prisma';

/** Nastavení Hubu v DB (klíč → text). Neznámý klíč = výchozí hodnota. */
export async function getSetting(klic: string, fallback = ''): Promise<string> {
  const row = await prisma.nastaveni.findUnique({ where: { klic } }).catch(() => null);
  return row?.hodnota ?? fallback;
}

export async function setSetting(klic: string, hodnota: string) {
  await prisma.nastaveni.upsert({ where: { klic }, create: { klic, hodnota }, update: { hodnota } });
}

/** Klíče, které smí měnit UI (nic jiného přes API nezapíše). */
export const SETTINGS = {
  /** Fáze 2: posílat videa do Gemini (free tier) na popis a hodnocení hooků. Výchozí VYPNUTO. */
  geminiVideo: 'gemini_video',
  /** Režim AI: 'auto' (Gemini s lokálním fallbackem) nebo 'offline' (pouze lokální Deep Model + Vision Model) */
  aiMode: 'ai_mode',
} as const;
