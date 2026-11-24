export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    if (!process.env.AUTH_SECRET) {
      console.error('[AUTH] AUTH_SECRET není nastaven v .env.local — přihlášení nebude fungovat.');
    }

    // Testovací Hub: bez plánovače, úklidu a zpracování záznamů (nesmí zasáhnout ostrá data).
    if (process.env.HUB_BACKGROUND_JOBS === 'off') return;

    const { runStartupSweeper } = await import('@/lib/startupSweeper');
    runStartupSweeper()
      .catch((err) => console.error('[INSTRUMENTATION] Startup sweeper error:', err))
      .finally(async () => {
        // Plánovač až po úklidu, aby nenarazil na podklady uvízlé z minulého běhu.
        const { startScheduler } = await import('@/lib/scheduler');
        startScheduler();
        // Automatické IG návrhy po dokončení zakázky — vlastní smyčka, dlouhý střih neblokuje publikování.
        const { startAutoDrafts } = await import('@/lib/autoDrafts');
        startAutoDrafts();
        // Příprava nahraných záznamů (proxy, HDR→SDR, pípnutí) — přerušené se vrátí do fronty.
        const { startIngest } = await import('@/lib/ingestQueue');
        startIngest().catch(err => console.error('[INSTRUMENTATION] Ingest start error:', err));
      });
  }
}
