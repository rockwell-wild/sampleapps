import { describe, expect, it } from "vitest";
import { addDays, addMonths, diffDays, isIsoDate, maxDate, minDate } from "@/lib/dates";
import { canonicalJson, hashDocument, sha256Hex } from "@/lib/hash";
import { fictionalAuditBlock } from "@/lib/signing/audit";

describe("dates", () => {
  it("validates ISO dates strictly", () => {
    expect(isIsoDate("2026-12-02")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-2-3")).toBe(false);
    expect(isIsoDate("12/02/2026")).toBe(false);
  });
  it("diffDays", () => {
    expect(diffDays("2026-12-02", "2027-07-02")).toBe(212);
    expect(diffDays("2026-12-02", "2026-12-02")).toBe(0);
    expect(diffDays("2027-01-01", "2026-12-31")).toBe(-1);
    expect(diffDays("2026-01-01", "2027-01-01")).toBe(365);
    expect(diffDays("2028-01-01", "2029-01-01")).toBe(366); // leap year
    expect(() => diffDays("nope", "2026-01-01")).toThrow(RangeError);
  });
  it("addMonths clamps to month end and crosses years", () => {
    expect(addMonths("2026-12-02", 12)).toBe("2027-12-02");
    expect(addMonths("2026-12-02", -5)).toBe("2026-07-02");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(addMonths("2026-12-31", 2)).toBe("2027-02-28");
  });
  it("maxDate", () => {
    expect(maxDate(["2027-01-01", "2026-12-31"])).toBe("2027-01-01");
    expect(maxDate([])).toBeNull();
  });
});

describe("hashing", () => {
  it("canonicalJson sorts keys at every depth and ignores undefined", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined } })).toBe(
      '{"a":{"d":[1,{"y":2,"z":1}]},"b":1}',
    );
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });
  it("sha256 matches known vectors", async () => {
    expect(await sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
  it("hashDocument is order-independent and sensitive to any change", async () => {
    const a = await hashDocument({
      type: "doc",
      content: [{ type: "paragraph", attrs: { x: 1, y: 2 } }],
    });
    const b = await hashDocument({
      content: [{ attrs: { y: 2, x: 1 }, type: "paragraph" }],
      type: "doc",
    });
    const c = await hashDocument({
      type: "doc",
      content: [{ type: "paragraph", attrs: { x: 1, y: 3 } }],
    });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("fictional audit block", () => {
  it("is deterministic and always in documentation ranges", () => {
    expect(fictionalAuditBlock("ctr_x")).toEqual(fictionalAuditBlock("ctr_x"));
    for (let i = 0; i < 50; i++) {
      const b = fictionalAuditBlock(`ctr_${i}`);
      expect(b.ipAddress).toMatch(/^(203\.0\.113|198\.51\.100)\.\d+$/);
      expect(b.userAgent).toContain("fictional");
    }
  });
});

describe("addDays and minDate", () => {
  it("cross month and year ends, and pick the earliest date", () => {
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(minDate(["2027-01-02", "2026-12-02", "2026-12-30"])).toBe("2026-12-02");
    expect(minDate([])).toBeNull();
  });
});
