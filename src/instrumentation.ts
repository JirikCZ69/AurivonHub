export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { runStartupSweeper } = await import('@/lib/startupSweeper');
    runStartupSweeper()
      .catch((err) => console.error('[INSTRUMENTATION] Startup sweeper error:', err))
      .finally(async () => {
        // Plánovač až po úklidu, aby nenarazil na podklady uvízlé z minulého běhu.
        const { startScheduler } = await import('@/lib/scheduler');
        startScheduler();
      });

    if (!process.env.AUTH_SECRET) {
      console.error('[AUTH] AUTH_SECRET není nastaven v .env.local — přihlášení nebude fungovat.');
    }
  }
}
