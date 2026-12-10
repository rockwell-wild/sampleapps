import { describe, expect, it } from "vitest";
import {
  MAX_CART_ITEMS,
  addItems,
  cartKey,
  clearCart,
  moveCart,
  parseCarts,
  removeItem,
  toLineInputs,
  type Carts,
} from "@/lib/q2c/cart";
import { explainStep } from "@/lib/q2c/price-notes";
import type { StepKind } from "@/lib/pricing/types";

const KINDS: StepKind[] = [
  "list",
  "adder",
  "ramp",
  "uplift",
  "volume",
  "promo",
  "discount",
  "net",
  "rebate",
];

const desk = { productId: "altis-desk", qty: 2, termMonths: 0, selection: { frame: "black" } };
const seats = { productId: "ashgrove-assistant", qty: 100, termMonths: 12 };

describe("cart", () => {
  it("keys by order, else by account, else none", () => {
    expect(cartKey("ord_abc12345", "acc_x")).toBe("order:ord_abc12345");
    expect(cartKey(null, "acc_x")).toBe("account:acc_x");
    expect(cartKey(null, null)).toBeNull();
  });

  it("adds, removes and clears", () => {
    let c: Carts = addItems({}, "order:o1", [desk, seats])!;
    expect(c["order:o1"]).toHaveLength(2);
    expect(c["order:o1"]![0]!.id).toMatch(/^ci_[a-z0-9]+$/);
    c = removeItem(c, "order:o1", c["order:o1"]![0]!.id);
    expect(c["order:o1"]!.map((i) => i.productId)).toEqual(["ashgrove-assistant"]);
    c = removeItem(c, "order:o1", c["order:o1"]![0]!.id);
    expect(c["order:o1"]).toBeUndefined();
    expect(clearCart(addItems({}, "order:o1", [desk])!, "order:o1")).toEqual({});
  });

  it("drops unset attributes from a selection", () => {
    const c = addItems({}, "order:o1", [
      { ...desk, selection: { frame: "black", light: undefined } },
    ])!;
    expect(c["order:o1"]![0]!.selection).toEqual({ frame: "black" });
  });

  it("refuses unknown products and more than the cap", () => {
    expect(addItems({}, "order:o1", [{ ...seats, productId: "no-such-product" }])).toBeNull();
    const many = Array.from({ length: MAX_CART_ITEMS }, () => seats);
    const full = addItems({}, "order:o1", many)!;
    expect(full["order:o1"]).toHaveLength(MAX_CART_ITEMS);
    expect(addItems(full, "order:o1", [seats])).toBeNull();
  });

  it("moves an account cart onto an order, appending", () => {
    let c = addItems({}, "account:acc_1", [desk])!;
    c = addItems(c, "order:o1", [seats])!;
    const moved = moveCart(c, "account:acc_1", "order:o1");
    expect(moved["account:acc_1"]).toBeUndefined();
    expect(moved["order:o1"]!.map((i) => i.productId)).toEqual([
      "ashgrove-assistant",
      "altis-desk",
    ]);
    expect(moveCart(moved, "order:o1", "order:o1")).toBe(moved);
  });

  it("drops stored carts that do not validate", () => {
    const good = addItems({}, "order:o1", [seats])!;
    expect(parseCarts(JSON.stringify(good))).toEqual(good);
    expect(parseCarts(null)).toEqual({});
    expect(parseCarts("not json")).toEqual({});
    const tampered = { "order:o1": [{ ...good["order:o1"]![0]!, priceMinor: 1 }] };
    expect(parseCarts(JSON.stringify(tampered))).toEqual({});
    const deep = { "order:o1": [{ ...good["order:o1"]![0]!, discountBps: 9000 }] };
    expect(parseCarts(JSON.stringify(deep))).toEqual({});
  });

  it("sends only line inputs to the batch endpoint, never a price", () => {
    const c = addItems({}, "order:o1", [
      { ...desk, group: "Workspace bundle", discountBps: 1000, discountReason: "Workspace bundle" },
    ])!;
    expect(toLineInputs(c["order:o1"]!)).toEqual([
      {
        productId: "altis-desk",
        qty: 2,
        termMonths: 0,
        selection: { frame: "black" },
        group: "Workspace bundle",
      },
    ]);
  });
});

describe("price step notes", () => {
  it("explains every step kind", () => {
    for (const kind of KINDS) expect(explainStep({ kind }).length).toBeGreaterThan(20);
  });
});
