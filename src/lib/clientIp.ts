/**
 * Adresa klienta pro limity a doklad o schválení nabídky.
 * Za Cloudflare tunelem ji do cf-connecting-ip vždy zapisuje Cloudflare (hodnotu od klienta přepíše).
 * První položka x-forwarded-for je naopak volně podvržitelná, proto se bere až poslední.
 */
export function clientIp(request: Request): string {
  const h = request.headers;
  const ip = h.get('cf-connecting-ip') || h.get('x-forwarded-for')?.split(',').pop() || 'neznámá';
  return ip.trim().slice(0, 64);
}
