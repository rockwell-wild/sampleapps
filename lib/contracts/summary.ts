import type { Product } from "@/lib/catalog/types";
import type { Selection } from "@/lib/rules";

/** Human-readable configuration summary, e.g. "Edition: Professional; Add-on modules: Analytics, Single sign-on". */
export function summarizeSelection(
  product: Product,
  selection: Selection | Record<string, string[]> | undefined,
): string {
  if (!product.config || !selection) return "Standard configuration";
  const parts: string[] = [];
  for (const attr of product.config.attributes) {
    const raw = selection[attr.id];
    const ids = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
    const labels = ids
      .map((id) => attr.options.find((o) => o.id === id)?.label)
      .filter((x): x is string => Boolean(x));
    if (labels.length) parts.push(`${attr.label}: ${labels.join(", ")}`);
  }
  return parts.join("; ") || "Standard configuration";
}

export function formatTerm(months: number): string {
  if (months <= 0) return "One-time";
  if (months % 12 === 0) {
    const y = months / 12;
    return `${y} year${y === 1 ? "" : "s"} (${months} months)`;
  }
  return `${months} months`;
}
