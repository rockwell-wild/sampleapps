import { describe, expect, it } from "vitest";
import { generateAccountFields } from "@/lib/accounts/generate";
import { accountFieldsSchema, accountPatchSchema } from "@/lib/accounts/schema";

describe("account generator", () => {
  it("is deterministic per seed and varies across seeds", () => {
    expect(generateAccountFields("a")).toEqual(generateAccountFields("a"));
    const names = new Set(
      Array.from({ length: 30 }, (_, i) => generateAccountFields(`s${i}`).name),
    );
    expect(names.size).toBeGreaterThan(20);
  });

  it("always produces schema-valid, fictional data", () => {
    for (let i = 0; i < 300; i++) {
      const a = generateAccountFields(`seed-${i}`);
      expect(accountFieldsSchema.safeParse(a).success, JSON.stringify(a)).toBe(true);
      expect(a.billingContact.email.endsWith(".example")).toBe(true);
      expect(a.billingContact.phone).toMatch(/ 555 01\d\d$/);
    }
  });

  it("can force a country, including Japan (JPY, no minor units)", () => {
    const a = generateAccountFields("force", { country: "JP" });
    expect(a.address.country).toBe("JP");
    expect(a.currency).toBe("JPY");
    expect(a.billingContact.phone).toMatch(/^\+81 /);
    expect(accountFieldsSchema.safeParse(a).success).toBe(true);
  });

  it("ties currency to country", () => {
    for (let i = 0; i < 100; i++) {
      const a = generateAccountFields(`c${i}`);
      const want = { US: "USD", GB: "GBP", DE: "EUR", JP: "JPY" }[a.address.country];
      expect(a.currency).toBe(want);
    }
  });
});

describe("account schemas", () => {
  const base = generateAccountFields("x");
  it("rejects unknown keys and bad values", () => {
    expect(accountFieldsSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(accountFieldsSchema.safeParse({ ...base, name: "" }).success).toBe(false);
    expect(
      accountFieldsSchema.safeParse({
        ...base,
        billingContact: { ...base.billingContact, email: "nope" },
      }).success,
    ).toBe(false);
    expect(accountFieldsSchema.safeParse({ ...base, currency: "XXX" }).success).toBe(false);
  });
  it("patch requires a field and allows partial nested objects", () => {
    expect(accountPatchSchema.safeParse({}).success).toBe(false);
    expect(accountPatchSchema.safeParse({ rev: 1 }).success).toBe(false);
    expect(accountPatchSchema.safeParse({ address: { city: "Thornby" } }).success).toBe(true);
    expect(accountPatchSchema.safeParse({ address: { city: "" } }).success).toBe(false);
    expect(accountPatchSchema.safeParse({ nope: 1 }).success).toBe(false);
  });
});
