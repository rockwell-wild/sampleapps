import { PRODUCTS } from "@/lib/catalog";

export interface PasteRow {
  productId: string;
  qty: number;
  termMonths: number;
}

/** Parse pasted rows: SKU, quantity, term in months (comma, tab or semicolon). A header row is skipped. */
export function parsePaste(text: string): {
  rows: PasteRow[];
  errors: string[];
} {
  const bySku = new Map(PRODUCTS.map((p) => [p.sku.toLowerCase(), p]));
  const rows: PasteRow[] = [];
  const errors: string[] = [];
  text
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter(Boolean)
    .forEach((raw, i) => {
      const [sku = "", q = "", t = ""] = raw.split(/[,\t;]/).map((x) => x.trim());
      if (i === 0 && !/^\d+$/.test(q)) return;
      const p = bySku.get(sku.toLowerCase());
      if (!p) return void errors.push(`Row ${i + 1}: unknown SKU "${sku}"`);
      const qty = Number(q);
      if (!Number.isInteger(qty) || qty < 1)
        return void errors.push(`Row ${i + 1}: quantity must be a whole number`);
      const termMonths = p.billing === "annual" ? (t === "" ? p.defaultTermMonths : Number(t)) : 0;
      if (!Number.isInteger(termMonths))
        return void errors.push(`Row ${i + 1}: term must be whole months`);
      rows.push({ productId: p.id, qty, termMonths });
    });
  return { rows, errors };
}
