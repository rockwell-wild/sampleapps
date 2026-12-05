import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * Walks every route file under app/api and every HTTP method, so a new route cannot ship with Next's
 * empty 405, an HTML 404, or an endpoint mounted under the wrong method or path.
 */

// Tag each mounted handler with its endpoint, so the test can see what every route file serves.
vi.mock("@/lib/api/endpoint", async (orig) => {
  const real = await orig<typeof import("@/lib/api/endpoint")>();
  return {
    ...real,
    toRoute: (def: { name: string }) =>
      Object.assign(
        async () => new Response(JSON.stringify({ mounted: def.name }), { status: 299 }),
        { def },
      ),
  };
});

const { METHODS } = await import("@/lib/api/routes");
const { RULES } = await import("@/lib/access/rules");

const ROOT = path.resolve(__dirname, "../..");
const API = path.join(ROOT, "app/api");

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

/** `app/api/v1/orders/[id]/route.ts` becomes `/api/v1/orders/:id`, the form endpoints document. */
const urlOf = (file: string) =>
  "/" +
  path
    .relative(path.join(ROOT, "app"), path.dirname(file))
    .split(path.sep)
    .map((s) => s.replace(/^\[\.\.\.(\w+)\]$/, "*").replace(/^\[(\w+)\]$/, ":$1"))
    .join("/");

type Mod = Record<string, unknown>;
type Tagged = ((req: Request) => Promise<Response>) & {
  def?: { name: string; method: string; path: string };
};

const files = routeFiles(API).sort();
const modules = await Promise.all(
  files.map(async (f) => ({
    file: f,
    url: urlOf(f),
    mod: (await import(f)) as Mod,
  })),
);

const req = (method: string, url: string) =>
  new Request(`http://localhost${url.replace(/:\w+/g, "x").replace("*", "nope")}`, { method });

describe("every API route file answers every method", () => {
  it("finds the v1 routes, the chat route and the catch-all", () => {
    expect(modules.length).toBeGreaterThanOrEqual(81);
    expect(modules.map((m) => m.url)).toEqual(
      expect.arrayContaining(["/api/chat", "/api/*", "/api/v1/orders", "/api/v1/orders/:id"]),
    );
  });

  for (const { url, mod } of modules) {
    describe(url, () => {
      it("exports a handler for every method", () => {
        for (const m of METHODS) expect(typeof mod[m], `${url} ${m}`).toBe("function");
      });

      it("OPTIONS lists exactly the methods it serves, and every other method is a JSON 405 with Allow", async () => {
        const opts = await (mod.OPTIONS as Tagged)(req("OPTIONS", url));
        expect(opts.status).toBe(url === "/api/*" ? 404 : 204);
        if (url === "/api/*") return;

        const allow = opts.headers.get("allow")!.split(", ");
        expect(allow).toEqual(expect.arrayContaining(["OPTIONS"]));
        for (const m of METHODS) {
          if (allow.includes(m)) continue;
          const res = await (mod[m] as Tagged)(req(m, url));
          expect(res.status, `${m} ${url}`).toBe(405);
          expect(res.headers.get("allow")).toBe(allow.join(", "));
          expect(res.headers.get("content-type")).toMatch(/^application\/json/);
          if (m !== "HEAD") {
            const body = (await res.json()) as { error: { code: string; requestId: string } };
            expect(body.error.code).toBe("method_not_allowed");
            expect(body.error.requestId).toBeTruthy();
          }
        }
      });

      if (url.startsWith("/api/v1/")) {
        it("mounts each endpoint under its own method and documented path", () => {
          const served = METHODS.filter((m) => (mod[m] as Tagged).def);
          expect(served.length, url).toBeGreaterThan(0);
          for (const m of served) {
            const def = (mod[m] as Tagged).def!;
            if (m === "HEAD") {
              expect(def, "HEAD runs GET").toBe((mod.GET as Tagged).def);
              continue;
            }
            expect(def.method, def.name).toBe(m);
            expect(def.path, def.name).toBe(url);
            expect(RULES, def.name).toHaveProperty([def.name]);
          }
        });
      }
    });
  }

  it("mounts every endpoint with an access rule exactly once", () => {
    const mounted = modules.flatMap(({ mod }) =>
      METHODS.filter((m) => m !== "HEAD")
        .map((m) => (mod[m] as Tagged).def?.name)
        .filter(Boolean),
    );
    expect(new Set(mounted).size).toBe(mounted.length);
    expect([...mounted].sort()).toEqual(Object.keys(RULES).sort());
  });

  it("answers an unknown API path with the JSON 404 for every method", async () => {
    const mod = modules.find((m) => m.url === "/api/*")!.mod;
    for (const m of METHODS) {
      const res = await (mod[m] as Tagged)(req(m, "/api/v1/nope"));
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toMatch(/^application\/json/);
      if (m !== "HEAD") expect((await res.json()).error.code).toBe("not_found");
    }
  });

  it("refuses an endpoint mounted under another method", async () => {
    const { routes } = await import("@/lib/api/routes");
    expect(() =>
      routes({ POST: { name: "orders.list", method: "GET", path: "/api/v1/orders" } }),
    ).toThrow("Endpoint orders.list is GET, but is mounted as POST");
  });
});
