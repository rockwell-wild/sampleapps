import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Example data is dealt to the sellers in turn, so with two or more records of a kind every seller
 * owns some. Owners used to come from a hash of the random record id, and about one load in eight
 * left the Sales Rep with no sample deals (the "My orders" e2e test failed on it now and then).
 */

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute } = await import("@/lib/api/endpoint");
const { loadSample } = await import("@/lib/api/endpoints/samples");
const { listOrders } = await import("@/lib/api/endpoints/orders");
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

let cookie = "";
beforeEach(async () => {
  __resetMemoryLimiter();
  cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
});

async function call(
  endpoint: Parameters<typeof toRoute>[0],
  method: string,
  url: string,
  body?: unknown,
) {
  __resetMemoryLimiter();
  const res = await toRoute(endpoint)(
    new Request(`http://localhost${url}`, {
      method,
      headers: { cookie, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );
  return { status: res.status, body: (await res.json()) as any };
}

describe("example data owners", () => {
  it.each(["deals", "portfolio"])(
    "%s: the orders are spread so every seller owns at least one",
    async (kind) => {
      for (let run = 0; run < 5; run++) {
        cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
        expect((await call(loadSample, "POST", "/api/v1/samples", { kind })).status).toBe(201);
        const orders = (await call(listOrders, "GET", "/api/v1/orders")).body.data as {
          ownerId: string;
        }[];
        expect(orders.length).toBeGreaterThanOrEqual(3);
        expect(new Set(orders.map((o) => o.ownerId))).toEqual(
          new Set(["u_mgr", "u_rep1", "u_rep2"]),
        );
      }
    },
  );
});
