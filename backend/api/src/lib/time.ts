/** Jour UTC « AAAA-MM-JJ ». Les quotas Cloudflare repartent à 0 h UTC, on s'aligne dessus. */
export function dayKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** Mois UTC « AAAA-MM ». */
export function monthKey(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 7);
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
