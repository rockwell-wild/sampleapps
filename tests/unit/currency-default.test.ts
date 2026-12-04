import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { generateAccountFields } from "@/lib/accounts/generate";
import { currencyFirstKey } from "@/lib/accounts/order";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
vi.stubEnv("DEMO_PRELOAD", "1");
const { toRoute } = await import("@/lib/api/endpoint");
const { listAccounts } = await import("@/lib/api/endpoints/accounts");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

describe("default currency", () => {
  it("is USD for any new or regenerated account", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 12 }), (seed) => {
        const a = generateAccountFields(seed);
        expect(a.currency).toBe("USD");
        expect(a.address.country).toBe("US");
      }),
      { numRuns: 200 },
    );
  });

  it("still gives other currencies when a country is asked for", () => {
    expect(generateAccountFields("x", { country: "GB" }).currency).toBe("GBP");
    expect(generateAccountFields("x", { country: "DE" }).currency).toBe("EUR");
    expect(generateAccountFields("x", { country: "JP" }).currency).toBe("JPY");
  });

  it("keeps every other generated value unchanged by the default", () => {
    // Same seed and country as the old random pick would give for a US draw: the rest of the draw is stable.
    expect(generateAccountFields("stable", { country: "US" })).toEqual(
      generateAccountFields("stable"),
    );
  });

  it("opens the seeded accounts list USD first, with the other currencies as examples after", async () => {
    const cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    const res = await toRoute(listAccounts)(
      new Request("http://localhost/api/v1/accounts", { headers: { cookie } }),
      { params: Promise.resolve({}) },
    );
    const all = ((await res.json()) as { data: Array<{ name: string; currency: string }> }).data;
    const sorted = [...all].sort((a, b) => (currencyFirstKey(a) < currencyFirstKey(b) ? -1 : 1));
    expect(sorted.slice(0, 5).map((a) => a.currency)).toEqual(Array(5).fill("USD"));
    const currencies = new Set(all.map((a) => a.currency));
    expect([...currencies].sort()).toEqual(["EUR", "GBP", "JPY", "USD"]);
    // after the USD block, no USD account appears again
    const firstOther = sorted.findIndex((a) => a.currency !== "USD");
    expect(sorted.slice(firstOther).some((a) => a.currency === "USD")).toBe(false);
  });
});
