/**
 * AURIVON ATELIER - PRECISION FORMATTERS
 * Standardized formatting helpers for luxury watchmaking, currency, and workshop metrics.
 */

/**
 * Formats a monetary amount into Czech Koruna with non-breaking spaces.
 * Example: 1500 -> "1 500 Kč"
 */
export function formatCurrency(amount: number | string | null | undefined): string {
  if (amount === null || amount === undefined || amount === '') return '0 Kč';
  const num = typeof amount === 'string' ? parseFloat(amount) : amount;
  if (isNaN(num)) return '0 Kč';

  return new Intl.NumberFormat('cs-CZ', {
    style: 'currency',
    currency: 'CZK',
    maximumFractionDigits: 0,
  }).format(num);
}

/**
 * Formats a date string or Date object into a readable Atelier format.
 * Example: "2026-10-21" -> "21. 10. 2026"
 */
export function formatDate(
  date: string | Date | null | undefined,
  includeTime: boolean = false
): string {
  if (!date) return '—';
  const d = typeof date === 'string' ? new Date(date) : date;
  if (isNaN(d.getTime())) return '—';

  if (includeTime) {
    return new Intl.DateTimeFormat('cs-CZ', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  }

  return new Intl.DateTimeFormat('cs-CZ', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

/**
 * Formats Timegrapher daily rate deviation.
 * Example: "+2.4" -> "+2.4 s/d", "-1.2" -> "-1.2 s/d"
 */
export function formatRateDeviation(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === '') return '—';
  const str = String(val).trim();
  if (!str) return '—';
  const num = parseFloat(str);
  if (isNaN(num)) return str;

  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toFixed(1)} s/d`;
}

/**
 * Formats Timegrapher amplitude.
 * Example: "285" -> "285°"
 */
export function formatAmplitude(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === '') return '—';
  const str = String(val).trim();
  if (!str) return '—';
  return str.endsWith('°') ? str : `${str}°`;
}

/**
 * Formats Timegrapher beat error.
 * Example: "0.2" -> "0.2 ms"
 */
export function formatBeatError(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === '') return '—';
  const str = String(val).trim();
  if (!str) return '—';
  return str.endsWith('ms') ? str : `${str} ms`;
}
