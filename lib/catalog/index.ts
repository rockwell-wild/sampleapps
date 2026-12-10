import { fromUsdMinor, type Currency } from "@/lib/money";
import type { ConfigModel } from "@/lib/rules";
import { PRODUCTS } from "./products";
import type { Category, Product } from "./types";

export * from "./types";
export { PRODUCTS };

export function getProduct(id: string): Product | undefined {
  return PRODUCTS.find((p) => p.id === id);
}

export function searchProducts(query: string, category?: Category): Product[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = PRODUCTS.filter((p) => {
    if (category && p.category !== category) return false;
    if (terms.length === 0) return true;
    const hay =
      `${p.name} ${p.sku} ${p.description} ${p.category} ${p.kind} ${p.tags.join(" ")} ${(p.aliases ?? []).join(" ")}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
  // The flagship leads; everything else keeps catalog order.
  return [...found.filter((p) => p.flagship), ...found.filter((p) => !p.flagship)];
}

function localizeModel(model: ConfigModel, c: Currency): ConfigModel {
  const money = <T extends { amountMinor: number } | undefined>(m: T): T =>
    (m ? { ...m, amountMinor: fromUsdMinor(m.amountMinor, c) } : m) as T;
  return {
    ...model,
    attributes: model.attributes.map((a) => ({
      ...a,
      options: a.options.map((o) => ({ ...o, price: money(o.price), cost: money(o.cost) })),
    })),
  };
}

/** Returns a copy of the product with every money amount converted from USD at the fixed demo rate. */
export function localizeProduct(p: Product, currency: Currency): Product {
  if (currency === "USD") return p;
  return {
    ...p,
    listUnitMinor: fromUsdMinor(p.listUnitMinor, currency),
    costUnitMinor: fromUsdMinor(p.costUnitMinor, currency),
    rebate: p.rebate
      ? { ...p.rebate, thresholdMinor: fromUsdMinor(p.rebate.thresholdMinor, currency) }
      : undefined,
    config: p.config ? localizeModel(p.config, currency) : undefined,
  };
}
