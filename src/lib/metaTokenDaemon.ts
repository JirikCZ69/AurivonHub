import prisma from '@/lib/prisma';
import { refreshToken, isFacebookToken, facebookTokenExpiry } from '@/lib/instagram';

export interface TokenStatus {
  platform: string;
  isConfigured: boolean;
  expiresAt: string | null;
  daysRemaining: number | null;
  needsRefresh: boolean;
  refreshed: boolean;
  status: 'VALID' | 'WARNING' | 'EXPIRED' | 'UNKNOWN_EXPIRY' | 'UNCONFIGURED';
  error?: string;
}

const ALERT_TITLE = 'Meta API Token Expirace';
/** Long-lived token platí 60 dní; obnovujeme, jakmile zbývá méně než 50 → ~každých 10 dní. */
const REFRESH_BELOW_DAYS = 50;
const WARN_BELOW_DAYS = 10;

/** Upozornění nejvýše jednou za 24 h. */
async function alertOnce(message: string) {
  const recent = await prisma.marketAlert.findFirst({
    where: { title: ALERT_TITLE, created_at: { gt: new Date(Date.now() - 24 * 3600_000) } },
    select: { id: true },
  });
  if (!recent) {
    await prisma.marketAlert.create({ data: { type: 'warning', title: ALERT_TITLE, message } }).catch(() => {});
  }
}

/** Po úspěšné obnově staré upozornění na expiraci ztrácí smysl. */
async function clearTokenAlerts() {
  await prisma.marketAlert.updateMany({ where: { title: ALERT_TITLE, is_read: false }, data: { is_read: true } }).catch(() => {});
}

/**
 * Instagram Login token (graph.instagram.com/refresh_access_token). Spouští ho plánovač 1× denně.
 * Neznámá expirace (token mladší 24 h při připojení) se doplní první úspěšnou obnovou.
 */
export async function checkAndRefreshToken(): Promise<TokenStatus> {
  const config = await prisma.socialIntegrationConfig.findUnique({ where: { platform: 'instagram' } });
  const base = { platform: 'instagram', refreshed: false };

  if (!config?.access_token) {
    return { ...base, isConfigured: false, expiresAt: null, daysRemaining: null, needsRefresh: false, status: 'UNCONFIGURED' };
  }

  const daysLeft = (d: Date | null) => (d ? Math.floor((d.getTime() - Date.now()) / 86_400_000) : null);

  // „EAA…“ token (Unified login) se přes ig_refresh_token obnovit nedá — jen ověříme platnost a expiraci.
  if (isFacebookToken(config.access_token)) {
    try {
      const expiresAt = await facebookTokenExpiry(config.access_token);
      await prisma.socialIntegrationConfig.update({ where: { id: config.id }, data: { token_expires_at: expiresAt } });
      const days = daysLeft(expiresAt);
      if (days !== null && days <= WARN_BELOW_DAYS) {
        await alertOnce(`Instagram token vyprší za ${days} dní. Vygenerujte nový v Meta App Dashboardu a vložte ho v Nastavení.`);
      } else {
        await clearTokenAlerts();
      }
      return {
        ...base, isConfigured: true, expiresAt: expiresAt?.toISOString() ?? null, daysRemaining: days,
        needsRefresh: false, status: days !== null && days <= WARN_BELOW_DAYS ? 'WARNING' : 'VALID',
      };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      await alertOnce(`Instagram token přestal platit (${error}). Vygenerujte nový a vložte ho v Nastavení.`);
      return { ...base, isConfigured: true, expiresAt: null, daysRemaining: null, needsRefresh: true, status: 'EXPIRED', error };
    }
  }

  const currentDays = daysLeft(config.token_expires_at);
  const expired = currentDays !== null && currentDays < 0;
  const needsRefresh = currentDays === null || currentDays < REFRESH_BELOW_DAYS;

  if (needsRefresh && !expired) {
    try {
      const { token, expiresAt } = await refreshToken(config.access_token);
      await prisma.socialIntegrationConfig.update({
        where: { id: config.id },
        data: { access_token: token, token_expires_at: expiresAt },
      });
      await clearTokenAlerts();
      return {
        ...base, refreshed: true, isConfigured: true, expiresAt: expiresAt.toISOString(),
        daysRemaining: daysLeft(expiresAt), needsRefresh: false, status: 'VALID',
      };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      if (currentDays !== null && currentDays <= WARN_BELOW_DAYS) {
        await alertOnce(`Instagram token vyprší za ${currentDays} dní a automatická obnova selhala (${error}). Připojte Instagram znovu v Nastavení.`);
      }
      return {
        ...base, isConfigured: true, expiresAt: config.token_expires_at?.toISOString() ?? null,
        daysRemaining: currentDays, needsRefresh: true, status: currentDays === null ? 'UNKNOWN_EXPIRY' : 'WARNING', error,
      };
    }
  }

  if (expired) {
    await alertOnce(`Instagram token vypršel ${config.token_expires_at!.toLocaleDateString('cs-CZ')}. Připojte Instagram znovu v Nastavení.`);
  }
  return {
    ...base,
    isConfigured: true,
    expiresAt: config.token_expires_at?.toISOString() ?? null,
    daysRemaining: currentDays,
    needsRefresh,
    status: expired ? 'EXPIRED' : 'VALID',
  };
}

