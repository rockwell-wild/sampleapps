import { CatalogView } from "@/components/q2c/catalog-view";
import { searchProducts } from "@/lib/catalog";

export const metadata = { title: "Catalog | Quote-to-Cash" };

export default async function Page({ searchParams }: PageProps<"/quote-to-cash/catalog">) {
  const q = (await searchParams).order;
  const orderId = typeof q === "string" && /^ord_[a-z0-9]{1,20}$/.test(q) ? q : undefined;
  const products = searchProducts("").map((p) => ({
    id: p.id,
    sku: p.sku,
    name: p.name,
    category: p.category,
    kind: p.kind,
    description: p.description,
    unit: p.unit,
    billing: p.billing,
    listUnitMinor: p.listUnitMinor,
    flagship: p.flagship === true,
  }));
  return <CatalogView products={products} orderId={orderId} />;
}
