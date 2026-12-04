import { describe, expect, it } from "vitest";
import { formatMoneyCompact } from "@/lib/money";

describe("formatMoneyCompact", () => {
  it("keeps small amounts exact and shortens large ones", () => {
    expect(formatMoneyCompact(123_45, "USD")).toBe("$123.45");
    expect(formatMoneyCompact(395_155_36, "USD")).toBe("$395.2K");
    expect(formatMoneyCompact(1_250_000_00, "USD")).toBe("$1.3M");
    expect(formatMoneyCompact(6_747_000, "JPY")).toBe("¥6.7M");
    expect(formatMoneyCompact(-40_000_00, "EUR")).toBe("-€40K");
  });
});
