import { describe, expect, it } from "vitest";
import { deskVisuals } from "@/lib/desk/order-visual";
import type { OrderLine } from "@/lib/orders/types";

const line = (productId: string, selection?: Record<string, string[]>, qty = 1) =>
  ({ id: `lin_${productId}`, productId, qty, selection }) as unknown as OrderLine;
const desk = line("altis-desk", {
  size: ["w180"],
  top: ["walnut"],
  frame: ["navy"],
  monitors: ["two"],
  backboard: ["slate"],
  light: ["led"],
});

describe("order visuals", () => {
  it("makes one picture per desk line and none for other products", () => {
    expect(deskVisuals([line("pinecrest-analytics")])).toEqual([]);
    const v = deskVisuals([desk, line("gateway-hub")]);
    expect(v).toHaveLength(1);
    expect(v[0]!.model.widthM).toBe(1.8);
  });

  it("shows the light on, and adds the chair and mat found on the same order", () => {
    const alone = deskVisuals([desk])[0]!.model;
    expect(alone.light?.on).toBe(true);
    expect(alone.parts.some((p) => p.id.startsWith("chair"))).toBe(false);
    const withExtras = deskVisuals([
      desk,
      line("altis-chair", { color: ["sage"] }),
      line("altis-desk-mat"),
    ])[0]!.model;
    expect(withExtras.parts.find((p) => p.id === "chair-seat")?.color).toBe("#7c9a86");
    expect(withExtras.parts.some((p) => p.id === "desk-mat")).toBe(true);
  });
});
