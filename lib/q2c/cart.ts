"use client";

import { useEffect } from "react";
import { create } from "zustand";
import { getProduct } from "@/lib/catalog";
import { MAX_MANUAL_DISCOUNT_BPS } from "@/lib/pricing/types";
import type { Selection } from "@/lib/rules";

/**
 * The cart: configured products waiting to be added to an order. Configuring adds to the cart; the
 * order's cart page adds the staged items to the order in one batch call when it opens, where they are
 * priced and adjusted.
 * It lives in this tab's sessionStorage, keyed by the order it is for (or by the account until an order
 * is chosen), and is checked strictly when read back. Nothing here is sent anywhere until the visitor adds the cart to the order, and the server
 * validates and reprices every line then, so a tampered cart can at worst be refused.
 */

export const MAX_CART_ITEMS = 50;
const STORAGE_KEY = "q2c-cart-v1";

export interface CartItem {
  id: string;
  productId: string;
  qty: number;
  termMonths: number;
  selection?: Record<string, string | string[]>;
  /** Puts the line in a named group, as a bundle does. */
  group?: string;
  /** A bundle discount, applied by the same line edit the order page uses once the line exists. */
  discountBps?: number;
  discountReason?: string;
}
export type Carts = Record<string, CartItem[]>;

// Hand-written checks rather than a zod schema: this module loads on catalog and order pages, and
// zod would bring its weight back to them (see "Bundle weight" in docs/architecture.md).
const ITEM_KEYS = new Set([
  "id",
  "productId",
  "qty",
  "termMonths",
  "selection",
  "group",
  "discountBps",
  "discountReason",
]);
const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const isStr = (v: unknown, re: RegExp): v is string => typeof v === "string" && re.test(v);
const OPTION = /^.{1,30}$/;

function isSelection(v: unknown): v is CartItem["selection"] {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const entries = Object.entries(v);
  return (
    entries.length <= 30 &&
    entries.every(
      ([k, x]) =>
        /^[a-z0-9_]{1,30}$/.test(k) &&
        (isStr(x, OPTION) ||
          (Array.isArray(x) && x.length <= 20 && x.every((o) => isStr(o, OPTION)))),
    )
  );
}

/** Strict: unknown fields, out-of-range numbers or a discount above the manual limit all fail. */
export function isCartItem(v: unknown): v is CartItem {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    Object.keys(o).every((k) => ITEM_KEYS.has(k)) &&
    isStr(o.id, /^ci_[a-z0-9]{1,24}$/) &&
    isStr(o.productId, /^[a-z0-9-]{1,40}$/) &&
    isInt(o.qty, 1, 100_000) &&
    isInt(o.termMonths, 0, 120) &&
    (o.selection === undefined || isSelection(o.selection)) &&
    (o.group === undefined || isStr(o.group, /^(?=.*\S).{1,40}$/)) &&
    (o.discountBps === undefined || isInt(o.discountBps, 1, MAX_MANUAL_DISCOUNT_BPS)) &&
    (o.discountReason === undefined || isStr(o.discountReason, /^.{0,120}$/))
  );
}

const CART_KEY = /^(order|account):[a-z0-9_]{1,40}$/;

/** What a page puts in the cart. A selection may hold unset attributes; they are dropped on add. */
export type NewCartItem = Omit<CartItem, "id" | "selection"> & { selection?: Selection };

const cleanSelection = (sel?: Selection): CartItem["selection"] => {
  if (!sel) return undefined;
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of Object.entries(sel)) if (v !== undefined) out[k] = v;
  return out;
};

/** Which cart a page adds to: its order's, or the account's until an order is chosen. */
export const cartKey = (orderId?: string | null, accountId?: string | null): string | null =>
  orderId ? `order:${orderId}` : accountId ? `account:${accountId}` : null;

const newId = () => `ci_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

/** Adds items to a cart. Refuses (returns null) past the cap or for an unknown product. */
export function addItems(carts: Carts, key: string, items: NewCartItem[]): Carts | null {
  const cur = carts[key] ?? [];
  if (cur.length + items.length > MAX_CART_ITEMS) return null;
  if (items.some((i) => !getProduct(i.productId))) return null;
  const added: CartItem[] = items.map(({ selection, ...rest }) => {
    const sel = cleanSelection(selection);
    return { ...rest, ...(sel ? { selection: sel } : {}), id: newId() };
  });
  return { ...carts, [key]: [...cur, ...added] };
}

export function removeItem(carts: Carts, key: string, id: string): Carts {
  const next = (carts[key] ?? []).filter((i) => i.id !== id);
  const out = { ...carts };
  if (next.length) out[key] = next;
  else delete out[key];
  return out;
}

export function clearCart(carts: Carts, key: string): Carts {
  const out = { ...carts };
  delete out[key];
  return out;
}

/** Moves an account's cart onto the order it is going to, appending to anything already there. */
export function moveCart(carts: Carts, from: string, to: string): Carts {
  if (from === to || !carts[from]?.length) return carts;
  const merged = [...(carts[to] ?? []), ...carts[from]!].slice(0, MAX_CART_ITEMS);
  const out = { ...carts, [to]: merged };
  delete out[from];
  return out;
}

/** Reads stored carts, dropping anything that does not validate. */
export function parseCarts(raw: string | null): Carts {
  if (!raw) return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
    const ok = Object.entries(v).every(
      ([k, items]) =>
        CART_KEY.test(k) &&
        Array.isArray(items) &&
        items.length <= MAX_CART_ITEMS &&
        items.every(isCartItem),
    );
    return ok ? (v as Carts) : {};
  } catch {
    return {};
  }
}

/** The lines the batch endpoint takes, in cart order. */
export const toLineInputs = (items: CartItem[]) =>
  items.map((i) => ({
    productId: i.productId,
    qty: i.qty,
    termMonths: i.termMonths,
    ...(i.selection ? { selection: i.selection as Selection } : {}),
    ...(i.group ? { group: i.group } : {}),
  }));

interface CartState {
  carts: Carts;
  loaded: boolean;
  load: () => void;
  add: (key: string, items: NewCartItem[]) => boolean;
  remove: (key: string, id: string) => void;
  clear: (key: string) => void;
  move: (from: string, to: string) => void;
}

const save = (carts: Carts) => {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(carts));
  } catch {
    /* storage blocked: the cart still works until the tab closes */
  }
};

export const useCartStore = create<CartState>((set, get) => {
  const commit = (carts: Carts) => {
    save(carts);
    set({ carts });
  };
  return {
    carts: {},
    loaded: false,
    load: () => {
      if (get().loaded) return;
      let raw: string | null = null;
      try {
        raw = window.sessionStorage.getItem(STORAGE_KEY);
      } catch {
        /* storage blocked */
      }
      set({ carts: parseCarts(raw), loaded: true });
    },
    add: (key, items) => {
      const next = addItems(get().carts, key, items);
      if (!next) return false;
      commit(next);
      return true;
    },
    remove: (key, id) => commit(removeItem(get().carts, key, id)),
    clear: (key) => commit(clearCart(get().carts, key)),
    move: (from, to) => commit(moveCart(get().carts, from, to)),
  };
});

const EMPTY: CartItem[] = [];

/** The items in one cart. Loads the stored carts after the first render, so server and client agree. */
export function useCart(key: string | null): CartItem[] {
  const load = useCartStore((s) => s.load);
  useEffect(load, [load]);
  return useCartStore((s) => (key ? (s.carts[key] ?? EMPTY) : EMPTY));
}
