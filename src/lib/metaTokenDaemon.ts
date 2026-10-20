import prisma from '@/lib/prisma';

export interface TokenStatus {
  platform: string;
  isConfigured: boolean;
  expiresAt: string | null;
  daysRemaining: number | null;
  needsRefresh: boolean;
  status: 'VALID' | 'WARNING' | 'EXPIRED' | 'UNCONFIGURED';
}

export async function checkAndRefreshToken(): Promise<TokenStatus> {
  const config = await prisma.socialIntegrationConfig.findUnique({
    where: { platform: 'instagram' },
  });

  if (!config || !config.access_token) {
    return {
      platform: 'instagram',
      isConfigured: false,
      expiresAt: null,
      daysRemaining: null,
      needsRefresh: false,
      status: 'UNCONFIGURED',
    };
  }

  const now = new Date();
  const expiresAt = config.token_expires_at ? new Date(config.token_expires_at) : new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);
  const diffMs = expiresAt.getTime() - now.getTime();
  const daysRemaining = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));

  const needsRefresh = daysRemaining <= 15;

  if (needsRefresh) {
    console.log(`[TOKEN DAEMON] Instagram token requires renewal (T-${daysRemaining} days remaining)...`);
    
    // Check if App ID and Secret are provided in env
    const appId = process.env.META_APP_ID;
    const appSecret = process.env.META_APP_SECRET;

    if (appId && appSecret) {
      try {
        const url = `https://graph.facebook.com/v19.0/oauth/access_token?grant_type=fb_exchange_token&client_id=${appId}&client_secret=${appSecret}&fb_exchange_token=${config.access_token}`;
        const res = await fetch(url);
        const data = await res.json();

        if (data.access_token) {
          const newExpiresAt = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);
          await prisma.socialIntegrationConfig.update({
            where: { id: config.id },
            data: {
              access_token: data.access_token,
              token_expires_at: newExpiresAt,
            },
          });
          console.log('[TOKEN DAEMON] Token successfully refreshed for 60 more days!');
          return {
            platform: 'instagram',
            isConfigured: true,
            expiresAt: newExpiresAt.toISOString(),
            daysRemaining: 60,
            needsRefresh: false,
            status: 'VALID',
          };
        }
      } catch (err) {
        console.error('[TOKEN DAEMON] Auto-refresh exchange failed:', err);
      }
    }

    // Create system alert if unable to automatically refresh
    await prisma.marketAlert.create({
      data: {
        type: 'warning',
        title: 'Meta API Token Expirace',
        message: `Instagram access token vyprší za ${daysRemaining} dní. Zkontrolujte prosím propojení v nastavení.`,
      },
    }).catch(() => {});

    return {
      platform: 'instagram',
      isConfigured: true,
      expiresAt: expiresAt.toISOString(),
      daysRemaining,
      needsRefresh: true,
      status: daysRemaining === 0 ? 'EXPIRED' : 'WARNING',
    };
  }

  return {
    platform: 'instagram',
    isConfigured: true,
    expiresAt: expiresAt.toISOString(),
    daysRemaining,
    needsRefresh: false,
    status: 'VALID',
  };
}
