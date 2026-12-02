import { describe, expect, it } from "vitest";
import { getProduct, localizeProduct } from "@/lib/catalog";
import { priceLine } from "@/lib/pricing";
import { buildWaterfall } from "@/lib/pricing/waterfall";

const price = (
  id: string,
  qty: number,
  termMonths: number,
  selection?: Record<string, string | string[]>,
) => {
  const r = priceLine(localizeProduct(getProduct(id)!, "USD"), "USD", {
    qty,
    termMonths,
    selection,
    asOf: "2026-12-02",
  });
  if (!r.ok) throw new Error(r.errors.join());
  return r;
};

describe("waterfall rows", () => {
  it("volume discount: list, floating decrease, net", () => {
    const rows = buildWaterfall(price("pinecrest-analytics", 120, 12).steps);
    expect(rows.map((r) => r.label)).toEqual(["List", "Volume discount (10%)", "Net"]);
    expect(rows[0]).toMatchObject({ total: 1_152_000, base: 0 });
    expect(rows[1]).toMatchObject({ base: 1_036_800, down: 115_200, up: 0 });
    expect(rows[2]).toMatchObject({ total: 1_036_800 });
  });

  it("promo: skipped promos are omitted from the chart", () => {
    const rows = buildWaterfall(price("pinecrest-workflow", 40, 12).steps);
    expect(rows.map((r) => r.key)).toEqual(["list", "promo:winter_launch", "net"]);
  });

  it("rebate: adds an effective net total and ends below net", () => {
    const rows = buildWaterfall(price("marlowe-care", 250, 12).steps);
    expect(rows.map((r) => r.label)).toEqual([
      "List",
      "Net",
      "Loyalty rebate (4%)",
      "Effective net",
    ]);
    expect(rows.at(-1)!.total).toBe(5_760_000);
    expect(rows.at(-2)).toMatchObject({ base: 5_760_000, down: 240_000 });
  });

  it("rebate not earned: no rebate or effective rows", () => {
    expect(buildWaterfall(price("marlowe-care", 208, 12).steps).map((r) => r.key)).toEqual([
      "list",
      "net",
    ]);
  });

  it("adders float upward from the running total", () => {
    const rows = buildWaterfall(
      price("altis-desk", 1, 0, { size: "w150", top: "walnut", frame: "black", accessory: "none" })
        .steps,
    );
    expect(rows[1]).toMatchObject({ label: "Size: 150 cm", base: 48_000, up: 6_000 });
    expect(rows[2]).toMatchObject({ label: "Top finish: Walnut", base: 54_000, up: 8_000 });
  });

  it("every floating row connects: base +/- value equals running", () => {
    for (const [id, q, t] of [
      ["tidewell-growth", 200, 36],
      ["tidewell-vault", 5, 48],
      ["marlowe-care", 300, 12],
    ] as const) {
      let prev = 0;
      for (const r of buildWaterfall(price(id, q, t).steps)) {
        if (r.total) prev = r.total;
        else {
          if (r.up) {
            expect(r.base).toBe(prev);
            expect(r.base + r.up).toBe(r.runningMinor);
          } else {
            expect(r.base).toBe(r.runningMinor);
            expect(r.base + r.down).toBe(prev);
          }
          prev = r.runningMinor;
        }
      }
    }
  });
});
