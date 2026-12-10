import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { DocEndpoint } from "@/lib/api/openapi";

/**
 * `public/openapi.json` is generated from the endpoints the route files actually mount, so it cannot
 * describe an endpoint that does not exist or miss one that does. This test rebuilds it and fails when
 * the committed file differs; `npm run openapi` (UPDATE_OPENAPI=1) writes it instead.
 */

// Capture each mounted endpoint definition instead of a handler, as the route contract test does.
vi.mock("@/lib/api/endpoint", async (orig) => {
  const real = await orig<typeof import("@/lib/api/endpoint")>();
  return {
    ...real,
    toRoute: (def: DocEndpoint) => Object.assign(async () => new Response(), { def }),
  };
});

const { buildOpenApi, openApiPath } = await import("@/lib/api/openapi");
const { RULES } = await import("@/lib/access/rules");
const { METHODS } = await import("@/lib/api/routes");

const ROOT = path.resolve(__dirname, "../..");
const FILE = path.join(ROOT, "public/openapi.json");

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

const mounted = new Map<string, DocEndpoint>();
for (const file of routeFiles(path.join(ROOT, "app/api/v1"))) {
  const mod = (await import(file)) as Record<string, { def?: DocEndpoint }>;
  for (const m of METHODS) {
    const def = mod[m]?.def;
    if (def && m !== "HEAD") mounted.set(def.name, def);
  }
}

const version = (
  JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as { version: string }
).version;
const spec = buildOpenApi([...mounted.values()], RULES, version) as {
  openapi: string;
  paths: Record<string, Record<string, any>>;
};
const text = `${JSON.stringify(spec, null, 2)}\n`;

if (process.env.UPDATE_OPENAPI === "1") writeFileSync(FILE, text);

const operations = Object.entries(spec.paths).flatMap(([p, ops]) =>
  Object.entries(ops).map(([method, op]) => ({ path: p, method, op })),
);

describe("OpenAPI description (public/openapi.json)", () => {
  it("is up to date with the endpoints (run `npm run openapi` after changing one)", () => {
    expect(readFileSync(FILE, "utf8")).toBe(text);
  });

  it("documents every mounted endpoint exactly once, and every endpoint with an access rule", () => {
    const ids = operations.map((o) => o.op.operationId as string);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual([...mounted.keys()].sort());
    expect(ids.sort()).toEqual(Object.keys(RULES).sort());
  });

  it("declares every path parameter, and only those", () => {
    for (const { path: p, method, op } of operations) {
      const inPath = [...p.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      const declared = (op.parameters ?? [])
        .filter((x: { in?: string }) => x.in === "path")
        .map((x: { name: string }) => x.name);
      expect(declared, `${method} ${p}`).toEqual(inPath);
    }
  });

  it("writes take a JSON body when they have input, and an optional Idempotency-Key", () => {
    for (const def of mounted.values()) {
      if (def.method === "GET") continue;
      const op = spec.paths[openApiPath(def.path)]![def.method.toLowerCase()];
      expect(op.parameters, def.name).toContainEqual({
        $ref: "#/components/parameters/IdempotencyKey",
      });
      if (def.input)
        expect(op.requestBody.content["application/json"].schema, def.name).toBeTruthy();
    }
  });

  it("request schemas refuse unknown keys, as the API does", () => {
    const bodies = operations.flatMap(({ op }) =>
      op.requestBody ? [op.requestBody.content["application/json"].schema] : [],
    );
    expect(bodies.length).toBeGreaterThan(30);
    const objects = bodies.filter((s: { type?: string }) => s.type === "object");
    for (const s of objects) expect(s.additionalProperties).toBe(false);
  });

  it("paginated lists take limit and cursor, and answer one page", () => {
    const orders = spec.paths["/api/v1/orders"]!.get;
    expect(orders.parameters.map((p: { name: string }) => p.name)).toEqual(["limit", "cursor"]);
    expect(orders.responses["2XX"].content["application/json"].schema).toEqual({
      $ref: "#/components/schemas/OrdersListResponse",
    });
    const page = (spec as any).components.schemas.OrdersListResponse;
    expect(page.required).toEqual(["data", "nextCursor"]);
    expect(page.properties.data.items).toEqual({ $ref: "#/components/schemas/OrderSummary" });
    expect(orders["x-permission"]).toBe("order:read");
  });
});
