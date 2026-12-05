/** ISO date (YYYY-MM-DD) helpers. UTC only, no local-time surprises. */

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export const isIsoDate = (s: string): boolean => {
  if (!ISO.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};

const toMs = (iso: string): number => {
  if (!isIsoDate(iso)) throw new RangeError(`Invalid ISO date: ${iso}`);
  return Date.parse(`${iso}T00:00:00Z`);
};

/** Whole days from a to b (negative if b is before a). */
export function diffDays(a: string, b: string): number {
  return Math.round((toMs(b) - toMs(a)) / DAY_MS);
}

/** Adds calendar months, clamping the day to the end of the target month (Jan 31 + 1 month = Feb 28). */
export function addMonths(iso: string, months: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new RangeError(`Invalid ISO date: ${iso}`);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

export const maxDate = (dates: string[]): string | null =>
  dates.length ? dates.reduce((a, b) => (a > b ? a : b)) : null;

export const minDate = (dates: string[]): string | null =>
  dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : null;

/** `iso` plus `days` (negative to go back). */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
