"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { ProductArt } from "@/components/q2c/product-art";
import { Badge } from "@/components/ui/badge";
import { SelectBox } from "@/components/ui/select-box";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { useAccountNames } from "@/components/q2c/use-account-names";
import type { Order } from "@/lib/orders/types";
import { getProduct } from "@/lib/catalog";
import { apiFetch } from "@/lib/api/client";
import { CATEGORIES, type Category, type ProductKind } from "@/lib/catalog/types";
import { formatMoney } from "@/lib/money";
import { useGuide } from "@/lib/q2c/guide";
import { orderStage } from "@/lib/orders/stage";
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
  const [forOrder, setForOrder] = useState<Order | null>(null);
  const publish = useGuide((g) => g.publish);
  useEffect(() => {
    if (!orderId) return;
    let off = false;
    apiFetch<Order>(`/api/v1/orders/${orderId}`)
      .then((o) => {
        if (off) return;
        setForOrder(o);
        publish({ orderId: o.id, orderNumber: o.number, stage: orderStage(o) });
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [orderId, publish]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category | "">("");
  const [items, setItems] = useState<CatalogSummary[]>(products);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [drafts, setDrafts] = useState<Order[] | null>(null);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; href?: string } | null>(null);
  const names = useAccountNames();

  // Only draft orders without a contract can take new lines. Fetched when a first product is picked.
  useEffect(() => {
    if (picked.size === 0 || drafts) return;
    apiFetch<{ data: Order[] }>("/api/v1/orders")
      .then((r) => {
        const open = r.data.filter((o) => o.status === "draft" && !o.contractId);
        setDrafts(open);
        setTarget((t) => t || open[0]?.id || "");
      })
      .catch(() => setDrafts([]));
  }, [picked.size, drafts]);

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  /** Adds each chosen product with its default quantity, term and configuration. */
  async function addToOrder() {
    if (!target) return;
    setBusy(true);
    setResult(null);
    let ok = 0;
    const failed: string[] = [];
    for (const id of picked) {
      const p = getProduct(id);
      if (!p) continue;
      try {
        await apiFetch(`/api/v1/orders/${target}/lines`, {
          method: "POST",
          body: {
            productId: p.id,
            qty: p.defaultQty,
            termMonths: p.billing === "one_time" ? 0 : p.defaultTermMonths,
          },
        });
        ok++;
      } catch {
        failed.push(p.name);
      }
    }
    setBusy(false);
    setPicked(new Set());
    const o = drafts?.find((d) => d.id === target);
    setResult({
      text: `${ok} product${ok === 1 ? "" : "s"} added${o ? ` to ${o.number}` : ""}${failed.length ? `. Could not add: ${failed.join(", ")}` : ""}.`,
      href: `/quote-to-cash/orders/${target}`,
    });
  }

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
      <h1 className="text-2xl font-semibold tracking-tight">Catalog</h1>
      {forOrder ? (
        <p
          className="mt-2 rounded-lg border border-border bg-muted px-3 py-2 text-sm"
          data-testid="catalog-for-order"
        >
          Configuring for <strong>{forOrder.number}</strong>. Items you add go to that order.{" "}
          <Link href={`/quote-to-cash/orders/${forOrder.id}`} className="text-link underline">
            Back to the order
          </Link>
        </p>
      ) : null}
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
                  aria-label="Order to add the selected products to"
                >
                  {(drafts ?? []).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.number}
                      {names[o.accountId] ? `, ${names[o.accountId]}` : ""}
                    </option>
                  ))}
                </Select>
              </label>
              <Button size="sm" disabled={busy || !target} onClick={addToOrder}>
                Add to order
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
              Open the order
            </Link>
          ) : null}
        </p>
      ) : null}

      <ul className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Products">
        {items.map((p) => (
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
            <ProductArt productId={p.id} category={p.category} className="aspect-[16/7] w-full" />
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
      {items.length === 0 ? (
        <p role="status" className="mt-6 text-muted-foreground">
          No products match your search.
        </p>
      ) : null}
    </>
  );
}
