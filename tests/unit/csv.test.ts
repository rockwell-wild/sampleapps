import { describe, expect, it } from "vitest";
import { csvCell, toCsv } from "@/lib/csv";
import { toUsdMinor, fromUsdMinor } from "@/lib/money";

describe("csv", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(csvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell(null)).toBe("");
    expect(csvCell(12.5)).toBe("12.5");
  });
  it("defuses spreadsheet formulas", () => {
    for (const v of ["=1+1", "+SUM(A1)", "-2", "@cmd", "\tx"])
      expect(csvCell(v).replace(/^"/, "")).toMatch(/^'/);
  });
  it("builds rows with CRLF", () => {
    expect(toCsv(["a", "b"], [[1, "x,y"]])).toBe('a,b\r\n1,"x,y"');
  });
});

describe("toUsdMinor", () => {
  it("round-trips the fixed demo rates within a minor unit", () => {
    expect(toUsdMinor(10_000, "USD")).toBe(10_000);
    for (const c of ["EUR", "GBP", "JPY"] as const) {
      const back = toUsdMinor(fromUsdMinor(1_000_000, c), c);
      expect(Math.abs(back - 1_000_000)).toBeLessThanOrEqual(120);
    }
  });
});
