import { MAX_LINES_PER_ORDER } from "@/lib/orders/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/catalog")),
  ...(await import("@/lib/api/endpoints/pricing")),
  ...(await import("@/lib/api/endpoints/session")),
};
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
  params: Record<string, string> = {},
  headers: Record<string, string> = {},
) {
  const res = await toRoute(endpoint)(
    new Request(`http://localhost${url}`, {
      method,
      headers: { cookie, "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  );
  return { status: res.status, body: (await res.json()) as any, headers: res.headers };
}

async function newAccount() {
  const r = await call(ep.createAccount, "POST", "/api/v1/accounts", {});
  expect(r.status).toBe(201);
  return r.body;
}

describe("accounts", () => {
  it("creates, reads, lists", async () => {
    const a = await newAccount();
    expect(a.id).toMatch(/^acc_[a-z0-9]{8}$/);
    expect(a.billingContact.email).toMatch(/\.example$/);
    expect(
      (await call(ep.getAccount, "GET", `/api/v1/accounts/${a.id}`, undefined, { id: a.id })).body
        .name,
    ).toBe(a.name);
    expect((await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data).toHaveLength(1);
  });

  it("same seed gives the same fields", async () => {
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", { seed: "demo" })).body;
    const b = (await call(ep.createAccount, "POST", "/api/v1/accounts", { seed: "demo" })).body;
    expect({ ...a, id: 0, createdAt: 0, updatedAt: 0 }).toEqual({
      ...b,
      id: 0,
      createdAt: 0,
      updatedAt: 0,
    });
  });

  it("PATCH merges nested fields, bumps rev, validates, and detects conflicts", async () => {
    const a = await newAccount();
    const patch = (body: unknown) =>
      call(ep.patchAccount, "PATCH", `/api/v1/accounts/${a.id}`, body, { id: a.id });
    const ok = await patch({ name: "Renamed Co", address: { city: "Thornby" } });
    expect(ok.status).toBe(200);
    expect(ok.body.name).toBe("Renamed Co");
    expect(ok.body.address.city).toBe("Thornby");
    expect(ok.body.address.line1).toBe(a.address.line1);
    expect(ok.body.rev).toBe(2);
    expect((await patch({ billingContact: { email: "not-an-email" } })).status).toBe(422);
    expect((await patch({ name: "x", unknown: 1 })).status).toBe(422);
    expect((await patch({})).status).toBe(422);
    expect((await patch({ name: "Stale", rev: 1 })).status).toBe(409);
    expect((await patch({ name: "Fresh", rev: 2 })).status).toBe(200);
  });

  it("regenerate keeps the id and replaces data", async () => {
    const a = await newAccount();
    const r = await call(
      ep.regenerateAccount,
      "POST",
      `/api/v1/accounts/${a.id}/regenerate`,
      undefined,
      { id: a.id },
    );
    expect(r.status).toBe(200);
    expect(r.body.id).toBe(a.id);
    expect(r.body.seed).not.toBe(a.seed);
    expect(r.body.rev).toBe(2);
  });

  it("404s for unknown ids and cannot read another session's account", async () => {
    const a = await newAccount();
    expect(
      (
        await call(ep.getAccount, "GET", "/api/v1/accounts/acc_zzzzzzzz", undefined, {
          id: "acc_zzzzzzzz",
        })
      ).status,
    ).toBe(404);
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`; // different session
    expect(
      (await call(ep.getAccount, "GET", `/api/v1/accounts/${a.id}`, undefined, { id: a.id }))
        .status,
    ).toBe(404);
  });

  it("caps accounts per session", async () => {
    for (let i = 0; i < 20; i++)
      expect((await call(ep.createAccount, "POST", "/api/v1/accounts", {})).status).toBe(201);
    const over = await call(ep.createAccount, "POST", "/api/v1/accounts", {});
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe("limit_reached");
  });
});

describe("catalog", () => {
  it("lists 21 products, filters by category, query and alias", async () => {
    const all = (await call(ep.listProducts, "GET", "/api/v1/catalog/products")).body.data;
    expect(all).toHaveLength(21);
    const hw = (await call(ep.listProducts, "GET", "/api/v1/catalog/products?category=Hardware"))
      .body.data;
    expect(hw.map((p: any) => p.category)).toEqual(Array(5).fill("Hardware"));
    const q = (await call(ep.listProducts, "GET", "/api/v1/catalog/products?query=rebate")).body
      .data;
    expect(q.map((p: any) => p.id)).toEqual(["marlowe-care", "ashgrove-capacity"]);
    const alias = (await call(ep.listProducts, "GET", "/api/v1/catalog/products?query=copilot"))
      .body.data;
    expect(alias.map((p: any) => p.id)).toEqual(["ashgrove-assistant"]);
    expect(
      (await call(ep.listProducts, "GET", "/api/v1/catalog/products?category=Nope")).status,
    ).toBe(422);
  });
  it("gets a product and 404s unknown", async () => {
    expect(
      (
        await call(ep.getProductEndpoint, "GET", "/api/v1/catalog/products/altis-desk", undefined, {
          id: "altis-desk",
        })
      ).body.viewer,
    ).toBe("desk");
    expect(
      (
        await call(ep.getProductEndpoint, "GET", "/api/v1/catalog/products/nope", undefined, {
          id: "nope",
        })
      ).status,
    ).toBe(404);
  });
});

describe("pricing quote", () => {
  it("returns a full trace", async () => {
    const r = await call(ep.quoteLine, "POST", "/api/v1/pricing/quote", {
      productId: "pinecrest-analytics",
      qty: 120,
      termMonths: 12,
      asOf: "2026-12-02",
    });
    expect(r.status).toBe(200);
    expect(r.body.netTotalMinor).toBe(1_036_800);
    expect(r.body.steps.map((s: any) => s.id)).toEqual(["list", "volume", "net"]);
  });
  it("uses the account currency", async () => {
    const eur = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    await call(
      ep.patchAccount,
      "PATCH",
      `/api/v1/accounts/${eur.id}`,
      { currency: "EUR" },
      { id: eur.id },
    );
    const r = await call(ep.quoteLine, "POST", "/api/v1/pricing/quote", {
      productId: "pinecrest-analytics",
      qty: 10,
      termMonths: 12,
      accountId: eur.id,
    });
    expect(r.body.currency).toBe("EUR");
  });
  it("422 with reasons for an invalid configuration, 404 unknown product, 422 bad input", async () => {
    const bad = await call(ep.quoteLine, "POST", "/api/v1/pricing/quote", {
      productId: "altis-desk",
      qty: 1,
      termMonths: 0,
      selection: { size: "w120", top: "oak", frame: "black", features: ["cable_tray"] },
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe("invalid_configuration");
    expect(bad.body.error.details.errors).toContain("The cable tray does not fit the 120 cm top.");
    expect(
      (
        await call(ep.quoteLine, "POST", "/api/v1/pricing/quote", {
          productId: "nope",
          qty: 1,
          termMonths: 0,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call(ep.quoteLine, "POST", "/api/v1/pricing/quote", {
          productId: "altis-desk",
          qty: -1,
          termMonths: 0,
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call(ep.quoteLine, "POST", "/api/v1/pricing/quote", {
          productId: "altis-desk",
          qty: 1,
          termMonths: 0,
          extra: true,
        })
      ).status,
    ).toBe(422);
  });
});

describe("orders", () => {
  it("creates a draft order, adds priced lines, removes lines", async () => {
    const a = await newAccount();
    const o = await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id });
    expect(o.status).toBe(201);
    expect(o.body).toMatchObject({
      status: "draft",
      number: "ORD-0001",
      accountId: a.id,
      currency: a.currency,
      lines: [],
    });

    const add = await call(
      ep.addOrderLine,
      "POST",
      `/api/v1/orders/${o.body.id}/lines`,
      { productId: "tidewell-growth", qty: 200, termMonths: 36 },
      { id: o.body.id },
    );
    expect(add.status).toBe(201);
    expect(add.body.lines).toHaveLength(1);
    expect(add.body.lines[0].pricing.schedule).toHaveLength(3);
    expect(add.body.lines[0].productName).toBe("Tidewell Growth Plan");
    expect(add.body.rev).toBe(2);

    const bad = await call(
      ep.addOrderLine,
      "POST",
      `/api/v1/orders/${o.body.id}/lines`,
      { productId: "tidewell-growth", qty: 200, termMonths: 24 },
      { id: o.body.id },
    );
    expect(bad.status).toBe(422);

    const lineId = add.body.lines[0].id;
    const del = await call(
      ep.removeOrderLine,
      "DELETE",
      `/api/v1/orders/${o.body.id}/lines/${lineId}`,
      undefined,
      { id: o.body.id, lineId },
    );
    expect(del.body.lines).toHaveLength(0);
    expect(
      (
        await call(
          ep.removeOrderLine,
          "DELETE",
          `/api/v1/orders/${o.body.id}/lines/${lineId}`,
          undefined,
          { id: o.body.id, lineId },
        )
      ).status,
    ).toBe(404);
  });

  it("requires an existing account and caps lines", async () => {
    expect(
      (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: "acc_zzzzzzzz" })).status,
    ).toBe(404);
    const a = await newAccount();
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    for (let i = 0; i < MAX_LINES_PER_ORDER; i++) {
      __resetMemoryLimiter();
      expect(
        (
          await call(
            ep.addOrderLine,
            "POST",
            `/api/v1/orders/${o.id}/lines`,
            { productId: "gateway-hub", qty: 1, termMonths: 0 },
            { id: o.id },
          )
        ).status,
      ).toBe(201);
    }
    __resetMemoryLimiter();
    const over = await call(
      ep.addOrderLine,
      "POST",
      `/api/v1/orders/${o.id}/lines`,
      { productId: "gateway-hub", qty: 1, termMonths: 0 },
      { id: o.id },
    );
    expect(over.status).toBe(409);
  });
});

describe("session reset", () => {
  it("deletes this session's records only", async () => {
    const a = await newAccount();
    const mine = cookie;
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    const other = await newAccount();
    const otherCookie = cookie;
    cookie = mine;
    expect((await call(ep.resetSession, "POST", "/api/v1/session/reset")).body.ok).toBe(true);
    expect(
      (await call(ep.getAccount, "GET", `/api/v1/accounts/${a.id}`, undefined, { id: a.id }))
        .status,
    ).toBe(404);
    cookie = otherCookie;
    expect(
      (
        await call(ep.getAccount, "GET", `/api/v1/accounts/${other.id}`, undefined, {
          id: other.id,
        })
      ).status,
    ).toBe(200);
  });
});

describe("arranging order lines", () => {
  async function orderWithLines() {
    const a = await newAccount();
    const o = await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id });
    const id = o.body.id as string;
    const add = await call(
      ep.addOrderLinesBatch,
      "POST",
      `/api/v1/orders/${id}/lines/batch`,
      {
        lines: [
          { productId: "tidewell-growth", qty: 100, termMonths: 36, group: "Kit" },
          { productId: "tidewell-growth", qty: 200, termMonths: 36, group: "Kit" },
          { productId: "tidewell-growth", qty: 300, termMonths: 36 },
        ],
      },
      { id },
    );
    expect(add.status).toBe(201);
    return { id, lines: add.body.added as Array<{ id: string; group?: string; qty: number }> };
  }
  const arrange = (id: string, body: unknown) =>
    call(ep.arrangeOrderLines, "PATCH", `/api/v1/orders/${id}/arrange`, body, { id });

  it("keeps a group given at add time", async () => {
    const { lines } = await orderWithLines();
    expect(lines.map((l) => l.group)).toEqual(["Kit", "Kit", undefined]);
  });

  it("reorders, regroups, bumps the revision and reprices nothing", async () => {
    const { id, lines } = await orderWithLines();
    const [a, b, c] = lines as [(typeof lines)[0], (typeof lines)[0], (typeof lines)[0]];
    const r = await arrange(id, {
      order: [c.id, a.id, b.id],
      groups: { [c.id]: "Kit", [a.id]: null },
    });
    expect(r.status).toBe(200);
    expect(r.body.order).toEqual([c.id, a.id, b.id]);
    expect(r.body.groups).toEqual({ [c.id]: "Kit", [b.id]: "Kit" });
    const got = await call(ep.getOrder, "GET", `/api/v1/orders/${id}`, undefined, { id });
    expect(got.body.lines.map((l: { group?: string }) => l.group)).toEqual([
      "Kit",
      undefined,
      "Kit",
    ]);
    expect(got.body.lines.map((l: { qty: number }) => l.qty)).toEqual([300, 100, 200]);
    expect(got.body.rev).toBe(r.body.rev);
  });

  it("refuses an order that is not a permutation of the lines, and unknown groups", async () => {
    const { id, lines } = await orderWithLines();
    const ids = lines.map((l) => l.id);
    expect((await arrange(id, { order: ids.slice(1) })).status).toBe(422);
    expect((await arrange(id, { order: [ids[0], ids[0], ids[1]] })).status).toBe(422);
    expect((await arrange(id, { order: ids, groups: { ln_zzzzzzzz: "X" } })).status).toBe(422);
    expect((await arrange(id, { order: ids, groups: { [ids[0]!]: "" } })).status).toBe(422);
  });

  it("does not void an approval", async () => {
    const { fingerprint } = await import("@/lib/orders/approval");
    const a = { id: "ln_aaaaaaaa", adjust: { discountBps: 3000 }, pricing: { netTotalMinor: 1 } };
    const b = { id: "ln_bbbbbbbb", adjust: { discountBps: 3500 }, pricing: { netTotalMinor: 2 } };
    expect(fingerprint({ lines: [a, b] } as never)).toBe(fingerprint({ lines: [b, a] } as never));
  });
});
