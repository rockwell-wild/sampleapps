import { toCsv } from "@/lib/csv";

/** Saves rows as a CSV file in the browser. Cells are protected against spreadsheet formulas. */
export function downloadCsv(
  name: string,
  header: string[],
  rows: Array<Array<string | number | null | undefined>>,
): void {
  const url = URL.createObjectURL(
    new Blob([toCsv(header, rows)], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
