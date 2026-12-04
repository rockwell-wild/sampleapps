import { CatalogView } from "@/components/q2c/catalog-view";
import { searchProducts } from "@/lib/catalog";

export const metadata = { title: "Catalog | Quote-to-Cash" };

export default function Page() {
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
  return <CatalogView products={products} />;
}
