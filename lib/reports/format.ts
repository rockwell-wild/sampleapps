import { formatBps, formatMoney, formatMoneyCompact } from "@/lib/money";
import type { Bucket, FieldKind } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-03" reads "Mar 2026", "2026-Q1" reads "Q1 2026", an ISO day reads "Mar 5, 2026". */
export function formatDateLike(s: string): string {
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
  m = /^(\d{4})-(\d{2})$/.exec(s);
  if (m) return `${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
  m = /^(\d{4})-Q(\d)$/.exec(s);
  if (m) return `Q${m[2]} ${m[1]}`;
  return s;
}

/** A value as a person reads it. `compact` shortens money for tiles and chart labels. */
export function formatValue(kind: FieldKind, v: unknown, compact = false): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "number") {
    if (kind === "money") return compact ? formatMoneyCompact(v, "USD") : formatMoney(v, "USD");
    if (kind === "percent") return formatBps(v);
    return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  }
  if (kind === "date") return formatDateLike(String(v));
  return String(v);
}

export function bucketKey(iso: string, bucket: Bucket): string {
  switch (bucket) {
    case "day":
      return iso.slice(0, 10);
    case "month":
      return iso.slice(0, 7);
    case "year":
      return iso.slice(0, 4);
    case "quarter":
      return `${iso.slice(0, 4)}-Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1}`;
  }
}

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The first and last day a group key stands for, so a bar can drill into the records behind it. */
export function bucketBounds(key: string): [string, string] | null {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (m) return [key, key];
  m = /^(\d{4})-(\d{2})$/.exec(key);
  if (m)
    return [`${key}-01`, `${key}-${String(lastDay(Number(m[1]), Number(m[2]))).padStart(2, "0")}`];
  m = /^(\d{4})-Q(\d)$/.exec(key);
  if (m) {
    const startM = (Number(m[2]) - 1) * 3 + 1;
    const endM = startM + 2;
    return [
      `${m[1]}-${String(startM).padStart(2, "0")}-01`,
      `${m[1]}-${String(endM).padStart(2, "0")}-${lastDay(Number(m[1]), endM)}`,
    ];
  }
  m = /^(\d{4})$/.exec(key);
  if (m) return [`${key}-01-01`, `${key}-12-31`];
  return null;
}
