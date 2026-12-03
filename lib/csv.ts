/**
 * CSV for list exports. Cells that start with = + - @ or a control character are prefixed with a
 * single quote so a spreadsheet cannot run them as a formula (CSV injection). Numbers pass through.
 */
export function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(
  header: string[],
  rows: Array<Array<string | number | null | undefined>>,
): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
}
