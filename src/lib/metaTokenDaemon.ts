import prisma from '@/lib/prisma';

export interface TokenStatus {
  platform: string;
  isConfigured: boolean;
  expiresAt: string | null;
  daysRemaining: number | null;
  needsRefresh: boolean;
  refreshed: boolean;
  status: 'VALID' | 'WARNING' | 'EXPIRED' | 'UNKNOWN_EXPIRY' | 'UNCONFIGURED';
}

const ALERT_TITLE = 'Meta API Token Expirace';

/** Upozornění nejvýše jednou za 24 h — dřív vznikalo nové při každém volání endpointu. */
async function alertOnce(message: string) {
  const recent = await prisma.marketAlert.findFirst({
    where: { title: ALERT_TITLE, created_at: { gt: new Date(Date.now() - 24 * 3600_000) } },
    select: { id: true },
  });
  if (!recent) {
    await prisma.marketAlert.create({ data: { type: 'warning', title: ALERT_TITLE, message } }).catch(() => {});
  }
}

/**
 * Long-lived token (60 dní): v T-15 dní se automaticky vymění přes fb_exchange_token
 * (vyžaduje META_APP_ID a META_APP_SECRET v .env.local). Spouští ho plánovač 1× denně.
 */
export async function checkAndRefreshToken(): Promise<TokenStatus> {
  const config = await prisma.socialIntegrationConfig.findUnique({ where: { platform: 'instagram' } });
  const base = { platform: 'instagram', refreshed: false };

  if (!config?.access_token) {
    return { ...base, isConfigured: false, expiresAt: null, daysRemaining: null, needsRefresh: false, status: 'UNCONFIGURED' };
  }
  if (!config.token_expires_at) {
    // Neznámou expiraci si nevymýšlíme — hodinář ji doplní v Nastavení.
    return { ...base, isConfigured: true, expiresAt: null, daysRemaining: null, needsRefresh: false, status: 'UNKNOWN_EXPIRY' };
  }

  const daysRemaining = Math.floor((config.token_expires_at.getTime() - Date.now()) / 86_400_000);
  const expired = daysRemaining < 0;
  const needsRefresh = daysRemaining <= 15;

  if (needsRefresh && !expired) {
    const appId = process.env.META_APP_ID;
    const appSecret = process.env.META_APP_SECRET;
    if (appId && appSecret) {
      try {
        const params = new URLSearchParams({
          grant_type: 'fb_exchange_token', client_id: appId, client_secret: appSecret, fb_exchange_token: config.access_token,
        });
        const res = await fetch(`https://graph.facebook.com/v19.0/oauth/access_token?${params}`, { signal: AbortSignal.timeout(20_000) });
        const data = await res.json();
        if (data.access_token) {
          const expiresInS = Number(data.expires_in) || 60 * 24 * 3600;
          const newExpiresAt = new Date(Date.now() + expiresInS * 1000);
          await prisma.socialIntegrationConfig.update({
            where: { id: config.id },
            data: { access_token: data.access_token, token_expires_at: newExpiresAt },
          });
          console.log('[TOKEN DAEMON] Instagram token obnoven do', newExpiresAt.toISOString());
          return {
            ...base, refreshed: true, isConfigured: true, expiresAt: newExpiresAt.toISOString(),
            daysRemaining: Math.floor(expiresInS / 86400), needsRefresh: false, status: 'VALID',
          };
        }
        console.warn('[TOKEN DAEMON] Výměna tokenu selhala:', data.error?.message);
      } catch (err) {
        console.error('[TOKEN DAEMON] Výměna tokenu selhala:', err);
      }
    }
  }

  if (needsRefresh) {
    await alertOnce(expired
      ? `Instagram token vypršel ${config.token_expires_at.toLocaleDateString('cs-CZ')}. Zadejte nový v Nastavení.`
      : `Instagram token vyprší za ${daysRemaining} dní a nepodařilo se ho automaticky obnovit (META_APP_ID/SECRET). Obnovte ho v Nastavení.`);
  }

  return {
    ...base,
    isConfigured: true,
    expiresAt: config.token_expires_at.toISOString(),
    daysRemaining,
    needsRefresh,
    status: expired ? 'EXPIRED' : needsRefresh ? 'WARNING' : 'VALID',
  };
}
