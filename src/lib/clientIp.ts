import net from 'node:net';

/**
 * Adresa klienta pro limity a doklad o schválení nabídky.
 * Za Cloudflare tunelem ji do cf-connecting-ip vždy zapisuje Cloudflare (hodnotu od klienta přepíše).
 * První položka x-forwarded-for je naopak volně podvržitelná, proto se bere až poslední.
 */
/** Jeden domácí uživatel má v IPv6 celý rozsah /64; limit platí pro něj jako celek. */
export function limitKey(ip: string): string {
  if (net.isIP(ip) !== 6) return ip;
  if (/^::ffff:/i.test(ip)) return ip.slice(7);
  const [head, tail] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${full.slice(0, 4).map(x => x.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

export function clientIp(request: Request): string {
  const h = request.headers;
  const ip = h.get('cf-connecting-ip') || h.get('x-forwarded-for')?.split(',').pop() || 'neznámá';
  return ip.trim().slice(0, 64);
}

/** Klíč pro limity (doklad o schválení dostává celou adresu). */
export const clientLimitKey = (request: Request) => limitKey(clientIp(request));
