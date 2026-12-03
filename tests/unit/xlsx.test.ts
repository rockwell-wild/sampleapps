import { describe, expect, it } from "vitest";
import { buildXlsx, safeSheetNames } from "@/lib/xlsx";

const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe("xlsx writer", () => {
  it("produces a zip container with the expected parts", () => {
    const b = buildXlsx([
      {
        name: "Orders",
        header: true,
        rows: [
          ["A", "B"],
          ["x", { n: 1.5, fmt: "money" }],
        ],
      },
    ]);
    expect([b[0], b[1], b[2], b[3]]).toEqual([0x50, 0x4b, 3, 4]);
    const s = text(b);
    for (const part of ["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"])
      expect(s).toContain(part);
    expect(s).toContain('<sheet name="Orders"');
    expect(s).toContain("<v>1.5</v>");
  });

  it("escapes markup and keeps formula-like text as text", () => {
    const s = text(buildXlsx([{ name: "S", rows: [["=1+1 <b>&"]] }]));
    expect(s).toContain("&lt;b&gt;&amp;");
    expect(s).toContain('t="inlineStr"');
    expect(s).not.toContain("<f>");
  });

  it("makes sheet names valid and unique", () => {
    expect(safeSheetNames(["a/b", "A/B", "x".repeat(40)])).toEqual([
      "a b",
      "A B 2",
      "x".repeat(28),
    ]);
  });
});
