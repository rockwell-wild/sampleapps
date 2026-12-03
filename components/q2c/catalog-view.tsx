"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { ProductArt } from "@/components/q2c/product-art";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/field";
import { apiFetch } from "@/lib/api/client";
import { CATEGORIES, type Category, type ProductKind } from "@/lib/catalog/types";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

export interface CatalogSummary {
  id: string;
  sku: string;
  name: string;
  category: Category;
  kind: ProductKind;
  description: string;
  unit: string;
  billing: "annual" | "one_time";
  listUnitMinor: number;
}

const KIND_LABEL: Record<ProductKind, string> = {
  standalone: "Standard",
  configurable: "Configurable",
  parametric: "3D configurable",
  ramp: "Ramp deal",
  uplift: "Renewal uplift",
};

/**
 * The product list arrives with the page (server rendered), so tiles are visible immediately. Search and
 * category filters call the catalog API (debounced), so the API panel shows real traffic.
 */
export function CatalogView({ products }: { products: CatalogSummary[] }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category | "">("");
  const [items, setItems] = useState<CatalogSummary[]>(products);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    const t = setTimeout(
      async () => {
        const qs = new URLSearchParams();
        if (query.trim()) qs.set("query", query.trim());
        if (category) qs.set("category", category);
        try {
          const { data } = await apiFetch<{ data: CatalogSummary[] }>(
            `/api/v1/catalog/products${qs.size ? `?${qs}` : ""}`,
            { signal: ctrl.signal },
          );
          setItems(data);
          setError(null);
        } catch (e) {
          if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : "Search failed");
        }
      },
      query ? 250 : 0,
    );
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [query, category]);

  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Catalog" }]} />
      <h1 className="text-2xl font-bold">Catalog</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {items.length} product{items.length === 1 ? "" : "s"}. Select a product to configure and
        price it. List prices shown in USD per unit.
      </p>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-sm">
          <label htmlFor="catalog-search" className="sr-only">
            Search products
          </label>
          <Search
            aria-hidden
            className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground"
          />
          <Input
            id="catalog-search"
            type="search"
            placeholder="Search products"
            className="pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            maxLength={80}
          />
        </div>
        <div role="group" aria-label="Filter by category" className="flex flex-wrap gap-2">
          {(["", ...CATEGORIES] as const).map((c) => (
            <button
              key={c || "all"}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={cn(
                "rounded-full border border-border px-3 py-1.5 text-sm",
                category === c ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
              )}
            >
              {c || "All"}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-6 text-danger">
          {error}
        </p>
      ) : null}

      <ul className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Products">
        {items.map((p) => (
          <li
            key={p.id}
            className="lift group relative flex flex-col overflow-hidden rounded-2xl border border-border bg-card focus-within:ring-2 focus-within:ring-[var(--ring)]"
          >
            <ProductArt productId={p.id} category={p.category} className="aspect-[16/10] w-full" />
            <div className="flex flex-1 flex-col p-6 pt-5">
              <div className="flex flex-wrap gap-2">
                <Badge>{p.category}</Badge>
                <Badge>{KIND_LABEL[p.kind]}</Badge>
              </div>
              <h2 className="mt-3 text-lg font-semibold">
                {/* The link's ::after covers the whole tile, so clicking anywhere opens the product. */}
                <Link
                  href={`/quote-to-cash/catalog/${p.id}`}
                  className="outline-none after:absolute after:inset-0 after:rounded-2xl after:content-['']"
                >
                  {p.name}
                </Link>
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>
              <p className="mt-3 text-sm">
                From <strong>{formatMoney(p.listUnitMinor, "USD")}</strong> per {p.unit}
                {p.billing === "annual" ? " per year" : ""}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">SKU {p.sku}</p>
              <p className="mt-auto flex items-center gap-1 pt-4 text-sm font-medium text-link group-hover:underline">
                Configure and price <ArrowRight aria-hidden className="size-4" />
              </p>
            </div>
          </li>
        ))}
      </ul>
      {items.length === 0 ? (
        <p role="status" className="mt-6 text-muted-foreground">
          No products match your search.
        </p>
      ) : null}
    </>
  );
}
