"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/field";
import { apiFetch } from "@/lib/api/client";
import { CATEGORIES, type Category, type ProductKind } from "@/lib/catalog/types";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

interface Summary {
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

export function CatalogView() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category | "">("");
  const [items, setItems] = useState<Summary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    const t = setTimeout(
      async () => {
        const qs = new URLSearchParams();
        if (query.trim()) qs.set("query", query.trim());
        if (category) qs.set("category", category);
        try {
          const { data } = await apiFetch<{ data: Summary[] }>(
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
        {items ? `${items.length} product${items.length === 1 ? "" : "s"}` : "Loading…"}. List
        prices shown in USD per unit.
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
        {items?.map((p) => (
          <li key={p.id} className="rounded-xl border border-border bg-card p-5">
            <div className="flex flex-wrap gap-2">
              <Badge>{p.category}</Badge>
              <Badge>{KIND_LABEL[p.kind]}</Badge>
            </div>
            <h2 className="mt-3 text-lg font-semibold">
              <Link
                href={`/quote-to-cash/catalog/${p.id}`}
                className="underline-offset-4 hover:underline"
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
          </li>
        ))}
      </ul>
      {items && items.length === 0 ? (
        <p role="status" className="mt-6 text-muted-foreground">
          No products match your search.
        </p>
      ) : null}
    </>
  );
}
