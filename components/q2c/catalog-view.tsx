"use client";

import type { OrderSummary } from "@/lib/orders/summary";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, SearchX, Search } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { ProductArt } from "@/components/q2c/product-art";
import { Badge } from "@/components/ui/badge";
import { SelectBox } from "@/components/ui/select-box";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { useAccountNames } from "@/components/q2c/use-account-names";
import { getProduct } from "@/lib/catalog";
import { apiFetch, apiFetchAll } from "@/lib/api/client";
import { isOrderOpen } from "@/lib/orders/lock";
import { loadContractRefs } from "@/components/q2c/order-contracts";
import { CATEGORIES, type Category, type ProductKind } from "@/lib/catalog/types";
import { formatMoney } from "@/lib/money";
import { OrderRail } from "@/components/q2c/order-rail";
import { MAX_CART_ITEMS, cartKey, useCartStore, type NewCartItem } from "@/lib/q2c/cart";
import { cn } from "@/lib/utils";

type SortId = "default" | "name" | "price-asc" | "price-desc" | "category";
const SORTS: Record<SortId, string> = {
  default: "Featured",
  name: "Name",
  "price-asc": "Price, low to high",
  "price-desc": "Price, high to low",
  category: "Category",
};
type GroupId = "" | "category" | "billing" | "kind";
const GROUPS: Record<GroupId, string> = {
  "": "None",
  category: "Category",
  billing: "Billing",
  kind: "Type",
};

/** Filters and sorts the products the API returned. Featured keeps the catalog's own order. */
function arrange(
  items: CatalogSummary[],
  o: { sort: SortId; billing: "" | CatalogSummary["billing"]; kind: "" | ProductKind },
): CatalogSummary[] {
  const out = items.filter(
    (p) => (!o.billing || p.billing === o.billing) && (!o.kind || p.kind === o.kind),
  );
  const by: Record<SortId, ((a: CatalogSummary, b: CatalogSummary) => number) | null> = {
    default: null,
    name: (a, b) => a.name.localeCompare(b.name),
    "price-asc": (a, b) => a.listUnitMinor - b.listUnitMinor,
    "price-desc": (a, b) => b.listUnitMinor - a.listUnitMinor,
    category: (a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name),
  };
  const cmp = by[o.sort];
  return cmp ? [...out].sort(cmp) : out;
}

function groupItems(
  items: CatalogSummary[],
  g: GroupId,
): Array<{ key: string; rows: CatalogSummary[] }> {
  if (!g) return [{ key: "", rows: items }];
  const label = (p: CatalogSummary) =>
    g === "category"
      ? p.category
      : g === "billing"
        ? p.billing === "annual"
          ? "Per year"
          : "One time"
        : KIND_LABEL[p.kind];
  const m = new Map<string, CatalogSummary[]>();
  for (const p of items) m.set(label(p), [...(m.get(label(p)) ?? []), p]);
  return [...m.entries()].map(([key, rows]) => ({ key, rows }));
}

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
  flagship?: boolean;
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
export function CatalogView({
  products,
  orderId,
}: {
  products: CatalogSummary[];
  /** Set when the user came from an order: products are configured for it. */
  orderId?: string;
}) {
  const suffix = orderId ? `?order=${orderId}` : "";
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category | "">("");
  const [sort, setSort] = useState<SortId>("default");
  const [billing, setBilling] = useState<"" | CatalogSummary["billing"]>("");
  const [kind, setKind] = useState<"" | ProductKind>("");
  const [groupBy, setGroupBy] = useState<GroupId>("");
  const [items, setItems] = useState<CatalogSummary[]>(products);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<OrderSummary[] | null>(null);
  const [target, setTarget] = useState("");
  const [result, setResult] = useState<{ text: string; href?: string } | null>(null);
  const addToCartStore = useCartStore((s) => s.add);
  const names = useAccountNames();

  // Only draft orders no contract was generated from can take new lines. Fetched when a first product is picked.
  useEffect(() => {
    if (picked.size === 0 || drafts) return;
    Promise.all([apiFetchAll<OrderSummary>("/api/v1/orders"), loadContractRefs()])
      .then(([r, contracts]) => {
        const open = r.data.filter((o) => isOrderOpen(o, contracts));
        setDrafts(open);
        setTarget(
          (t) => t || (open.some((o) => o.id === orderId) ? orderId! : (open[0]?.id ?? "")),
        );
      })
      .catch(() => setDrafts([]));
  }, [picked.size, drafts, orderId]);

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  /** Puts each chosen product in the order's cart with its default quantity, term and configuration. */
  function addToCart() {
    const key = cartKey(target);
    if (!key) return;
    const items: NewCartItem[] = [...picked].flatMap((id) => {
      const p = getProduct(id);
      return p
        ? [
            {
              productId: p.id,
              qty: p.defaultQty,
              termMonths: p.billing === "one_time" ? 0 : p.defaultTermMonths,
            },
          ]
        : [];
    });
    const o = drafts?.find((d) => d.id === target);
    if (!addToCartStore(key, items)) {
      setResult({ text: `The cart holds at most ${MAX_CART_ITEMS} items. Nothing was added.` });
      return;
    }
    setPicked(new Set());
    setResult({
      text: `${items.length} product${items.length === 1 ? "" : "s"} added to the cart${o ? ` for ${o.number}` : ""}. Set quantities and add them to the order on the pricing sheet.`,
      href: `/quote-to-cash/orders/${target}/sheet`,
    });
  }

  const clearFilters = () => {
    setQuery("");
    setCategory("");
    setBilling("");
    setKind("");
  };
  const activeFilters = [
    category ? `category ${category}` : null,
    billing ? (billing === "annual" ? "billed annually" : "one-time") : null,
    kind ? `type ${KIND_LABEL[kind]}` : null,
  ].filter(Boolean);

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

  const shown = arrange(items, { sort, billing, kind });
  const groups = groupItems(shown, groupBy);

  return (
    <>
      {orderId ? <OrderRail orderId={orderId} /> : null}
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Catalog" }]} />
      <h1 className="text-2xl font-semibold tracking-tight">Catalog</h1>
      {orderId ? (
        <p className="mt-2 text-sm text-muted-foreground" data-testid="catalog-for-order">
          Items you add go to the cart for the order above. Add the cart to the order on the pricing
          sheet.
        </p>
      ) : null}
      <p className="mt-1 text-sm text-muted-foreground">
        {shown.length} product{shown.length === 1 ? "" : "s"}. Select a product to configure and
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
        <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">Billing</span>
            <Select
              className="h-8 w-auto text-sm"
              value={billing}
              onChange={(e) => setBilling(e.target.value as typeof billing)}
            >
              <option value="">Any</option>
              <option value="annual">Per year</option>
              <option value="one_time">One time</option>
            </Select>
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">Type</span>
            <Select
              className="h-8 w-auto text-sm"
              value={kind}
              onChange={(e) => setKind(e.target.value as typeof kind)}
            >
              <option value="">Any</option>
              {(Object.keys(KIND_LABEL) as ProductKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </Select>
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">Sort</span>
            <Select
              className="h-8 w-auto text-sm"
              value={sort}
              onChange={(e) => setSort(e.target.value as SortId)}
              data-testid="catalog-sort"
            >
              {(Object.keys(SORTS) as SortId[]).map((k) => (
                <option key={k} value={k}>
                  {SORTS[k]}
                </option>
              ))}
            </Select>
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">Group by</span>
            <Select
              className="h-8 w-auto text-sm"
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as GroupId)}
              data-testid="catalog-group"
            >
              {(Object.keys(GROUPS) as GroupId[]).map((k) => (
                <option key={k} value={k}>
                  {GROUPS[k]}
                </option>
              ))}
            </Select>
          </label>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-6 text-danger">
          {error}
        </p>
      ) : null}

      {picked.size > 0 ? (
        <div
          role="region"
          aria-label="Actions for selected products"
          data-testid="catalog-bulk-bar"
          className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted px-3 py-2 text-sm"
        >
          <span aria-live="polite">{picked.size} selected</span>
          {drafts && drafts.length === 0 ? (
            <span className="text-muted-foreground">
              No draft order to add to. Create an order first.
            </span>
          ) : (
            <>
              <label className="flex items-center gap-2">
                <span>Add to</span>
                <Select
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  className="h-8 w-64"
                  aria-label="Order whose cart gets the selected products"
                >
                  {(drafts ?? []).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.number}
                      {names[o.accountId] ? `, ${names[o.accountId]}` : ""}
                    </option>
                  ))}
                </Select>
              </label>
              <Button size="sm" disabled={!target} onClick={addToCart}>
                Add to cart
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
            Clear
          </Button>
        </div>
      ) : null}
      {result ? (
        <p role="status" className="mt-4 text-sm" data-testid="catalog-bulk-result">
          {result.text}{" "}
          {result.href ? (
            <Link href={result.href} className="text-link underline">
              Go to pricing sheet
            </Link>
          ) : null}
        </p>
      ) : null}

      {groups.map(({ key, rows }) => (
        <section key={key || "all"} aria-label={key || undefined} className="mt-4">
          {key ? (
            <h2 className="mb-3 text-lg font-semibold" data-testid="catalog-group-header">
              {key} <span className="font-normal text-muted-foreground">({rows.length})</span>
            </h2>
          ) : null}
          <ul
            className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
            aria-label={key ? `${key} products` : "Products"}
          >
            {rows.map((p) => (
              <li
                key={p.id}
                className="lift group group/row relative flex flex-col overflow-hidden rounded-2xl border border-border bg-card focus-within:ring-2 focus-within:ring-[var(--ring)]"
              >
                <label className="absolute left-3 top-3 z-10 flex size-7 cursor-pointer items-center justify-center rounded-full bg-card/90 shadow">
                  <SelectBox
                    always={picked.size > 0}
                    checked={picked.has(p.id)}
                    onChange={() => toggle(p.id)}
                    aria-label={`Select ${p.name}`}
                  />
                </label>
                <ProductArt
                  productId={p.id}
                  category={p.category}
                  className="aspect-[16/7] w-full"
                />
                <div className="flex flex-1 flex-col p-6 pt-5">
                  <div className="flex flex-wrap gap-2">
                    {p.flagship ? <Badge>Flagship</Badge> : null}
                    <Badge>{p.category}</Badge>
                    <Badge>{KIND_LABEL[p.kind]}</Badge>
                  </div>
                  <h2 className="mt-3 text-lg font-semibold">
                    {/* The link's ::after covers the whole tile, so clicking anywhere opens the product. */}
                    <Link
                      href={`/quote-to-cash/catalog/${p.id}${suffix}`}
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
        </section>
      ))}
      {shown.length === 0 && !error ? (
        <div
          role="status"
          data-testid="catalog-empty"
          className="mt-6 flex flex-col items-start gap-3 rounded-2xl border border-dashed border-border bg-card p-6"
        >
          <SearchX aria-hidden className="size-6 text-muted-foreground" />
          <p className="text-lg font-semibold">No products found</p>
          <p className="text-sm text-muted-foreground">
            {query.trim() ? (
              <>Nothing in the catalog matches &ldquo;{query.trim()}&rdquo;</>
            ) : (
              "No products"
            )}
            {activeFilters.length ? ` with ${activeFilters.join(", ")}` : ""}. Try a product name, a
            SKU such as AG-PLAT, or a word like seats, support or tokens.
          </p>
          <Button variant="outline" size="sm" onClick={clearFilters}>
            Clear search and filters
          </Button>
        </div>
      ) : null}
    </>
  );
}
