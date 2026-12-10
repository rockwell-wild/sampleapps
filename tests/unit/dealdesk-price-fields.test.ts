import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

/**
 * The model never produces a price. No tool input may carry a price, amount or total: this walks every
 * chat tool's input schema (nested objects, arrays, unions and optionals included) and the deal request
 * schemas, splits each field name into words (camelCase and snake_case), and fails on a money word.
 * The only exceptions are listed below, each with the reason it is safe.
 */
const { buildTools } = await import("@/lib/chat/tools");
const { getStore } = await import("@/lib/store");
const { dealRequestSchema, wireSchema } = await import("@/lib/dealdesk/request");
const { patchDealRequest } = await import("@/lib/api/endpoints/dealdesk");
const { MCP_TOOLS } = await import("@/lib/dealdesk/tool-core");

const MONEY_WORD = /^(?:price|amount|minor|total|net|cost)s?$/i;

const ALLOWED: Record<string, string> = {
  // A total the customer wrote in the email, verified against its quote by code. It is turned into a
  // discount only by impliedDiscountBps and applied only through the confirmation card.
  "dealRequest.discountAsk.targetTotal": "customer-stated target, converted by code",
  "dealRequest.discountAsk.targetTotal.amountMinor": "customer-stated target, converted by code",
  "dealPatch.request.discountAsk.targetTotal": "visitor-edited target, same path as above",
  "dealPatch.request.discountAsk.targetTotal.amountMinor": "visitor-edited target, same path",
  // The extraction's wire format: the customer's figure and its quote, verified before it is stored.
  "wire.discountAsk.amount": "customer-stated figure, verified against the email by code",
  // A per-unit figure the customer wrote; recorded for the review, never priced or converted.
  "dealRequest.discountAsk.perUnitAsk.amountMinor": "customer-stated, recorded only",
  "dealPatch.request.discountAsk.perUnitAsk.amountMinor": "visitor-edited, recorded only",
};

/** The MCP build tool takes the request itself; the same two customer-stated fields are its exceptions. */
const MCP_ALLOWED: Record<string, string> = {
  "mcp:build_quote_from_request.discountAsk.targetTotal":
    "customer-stated target, converted by code",
  "mcp:build_quote_from_request.discountAsk.targetTotal.amountMinor":
    "customer-stated target, converted by code",
  "mcp:build_quote_from_request.discountAsk.perUnitAsk.amountMinor":
    "customer-stated, recorded only",
};

export const words = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_\-]+/)
    .filter(Boolean);

type JS = Record<string, unknown>;
function fieldPaths(schema: JS, at: string, out: string[]) {
  const visit = (s: unknown, path: string) => fieldPaths((s ?? {}) as JS, path, out);
  for (const [k, v] of Object.entries((schema.properties ?? {}) as Record<string, unknown>)) {
    out.push(`${at}.${k}`);
    visit(v, `${at}.${k}`);
  }
  for (const key of ["anyOf", "oneOf", "allOf", "prefixItems"] as const)
    for (const s of (schema[key] as unknown[] | undefined) ?? []) visit(s, at);
  if (schema.items) visit(schema.items, at);
  if (schema.additionalProperties && typeof schema.additionalProperties === "object")
    visit(schema.additionalProperties, at);
  for (const s of Object.values((schema.$defs ?? schema.definitions ?? {}) as JS)) visit(s, at);
}

const pathsOf = (name: string, schema: z.ZodType) => {
  const out: string[] = [];
  fieldPaths(z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as JS, name, out);
  return out;
};

const offenders = (paths: string[]) =>
  paths.filter(
    (p) => words(p.split(".").pop()!).some((w) => MONEY_WORD.test(w)) && !(p in ALLOWED),
  );

describe("no tool input carries a price", () => {
  it("splits camelCase and snake_case names into words", () => {
    expect(words("targetTotal")).toEqual(["target", "Total"]);
    expect(words("unit_price_minor")).toEqual(["unit", "price", "minor"]);
    expect(words("networkId").some((w) => MONEY_WORD.test(w))).toBe(false);
    expect(words("listPriceUSD")).toEqual(["list", "Price", "USD"]);
  });

  it("finds a money field however deeply it is nested", () => {
    const s = z.object({
      a: z.array(
        z.union([z.object({ ok: z.string() }), z.object({ netTotal: z.number().optional() })]),
      ),
    });
    expect(offenders(pathsOf("t", s))).toEqual(["t.a.netTotal"]);
  });

  it("holds for every chat tool", () => {
    const tools = buildTools(
      { sid: "s_test", ip: "203.0.113.1", store: getStore(), emit: () => undefined },
      { n: 0 },
    ) as unknown as Record<string, { inputSchema: z.ZodType }>;
    const names = Object.keys(tools);
    expect(names.length).toBeGreaterThan(30);
    const all = names.flatMap((n) => pathsOf(n, tools[n]!.inputSchema));
    expect(all.length).toBeGreaterThan(100);
    expect(all).toContain("adjust_order_pricing.discountPercent");
    expect(all).toContain("build_quote_from_request.requestId");
    expect(offenders(all)).toEqual([]);
  });

  it("holds for every MCP tool, except the listed customer-stated fields", () => {
    const all = Object.entries(MCP_TOOLS).flatMap(([n, t]) => pathsOf(`mcp:${n}`, t.input));
    expect(all).toContain("mcp:build_quote_from_request.lines.productHint");
    expect(all).toContain("mcp:check_deal_health.discountPercent");
    expect(offenders(all).filter((p) => !(p in MCP_ALLOWED))).toEqual([]);
    for (const p of Object.keys(MCP_ALLOWED)) expect(all, p).toContain(p);
  });

  it("holds for the deal request, its edit and the extraction format, except the listed fields", () => {
    const all = [
      ...pathsOf("dealRequest", dealRequestSchema),
      ...pathsOf("dealPatch", patchDealRequest.input as z.ZodType),
      ...pathsOf("wire", wireSchema),
    ];
    expect(offenders(all)).toEqual([]);
    // Every exception is still in use, so the list cannot grow stale.
    for (const p of Object.keys(ALLOWED)) expect(all, p).toContain(p);
  });
});
