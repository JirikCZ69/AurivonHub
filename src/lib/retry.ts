/** Opakuje krátkou operaci (zápis do DB po nevratném kroku). Poslední chybu vyhodí. */
export async function withRetry<T>(fn: () => Promise<T>, waitsMs: number[] = [200, 1000, 3000]): Promise<T> {
  for (const wait of waitsMs) {
    try { return await fn(); } catch (err) {
      console.warn('[RETRY] Zápis se nepovedl, opakuji:', err instanceof Error ? err.message : err);
      await new Promise(r => setTimeout(r, wait));
    }
  }
  return fn();
}
