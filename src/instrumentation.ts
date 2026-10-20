export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { runStartupSweeper } = await import('@/lib/startupSweeper');
    runStartupSweeper().catch((err) => {
      console.error('[INSTRUMENTATION] Startup sweeper error:', err);
    });
  }
}
