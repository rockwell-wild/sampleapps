import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_RESULTS, search, type SearchInput } from "@/lib/search";

const account = (id: string, name: string, at = "2026-01-01T00:00:00Z") =>
  ({ id, name, industry: "Retail", currency: "USD", updatedAt: at, createdAt: at }) as never;
const order = (
  id: string,
  number: string,
  accountId: string,
  at: string,
  products: string[] = [],
) =>
  ({
    id,
    number,
    accountId,
    status: "draft",
    updatedAt: at,
    createdAt: at,
    lines: products.map((productName) => ({ productName })),
  }) as never;

const base: SearchInput = {
  accounts: [account("acc_00000001", "Northwind Traders"), account("acc_00000002", "Contoso Ltd")],
  orders: [
    order("ord_00000001", "ORD-0001", "acc_00000001", "2026-02-01T00:00:00Z", [
      "Pinecrest Analytics Seat",
    ]),
    order("ord_00000002", "ORD-0002", "acc_00000002", "2026-03-01T00:00:00Z"),
  ],
  contracts: [
    {
      id: "ctr_00000001",
      number: "CTR-0001",
      accountId: "acc_00000001",
      status: "draft",
      kind: "master",
      updatedAt: "2026-04-01T00:00:00Z",
    },
  ],
  assets: [],
  amendments: [],
  tasks: [
    {
      id: "tsk_00000001",
      title: "Call Northwind",
      note: "",
      dueDate: null,
      status: "open",
      link: null,
      createdAt: "",
      updatedAt: "2026-05-01T00:00:00Z",
      completedAt: null,
    },
  ],
  products: [
    {
      id: "pinecrest-analytics",
      name: "Pinecrest Analytics Seat",
      sku: "PC-ANL",
      category: "Software",
    },
  ],
};

describe("search", () => {
  it("with no query returns the most recently touched records, newest first, without products or tasks", () => {
    const r = search(base, "");
    expect(r.map((x) => x.label)).toEqual([
      "CTR-0001",
      "ORD-0002",
      "ORD-0001",
      "Northwind Traders",
      "Contoso Ltd",
    ]);
    expect(r.some((x) => x.kind === "product" || x.kind === "task")).toBe(false);
  });

  it("matches on label and on details such as the account name, case-insensitively", () => {
    expect(search(base, "ord-0001").map((x) => x.id)).toEqual(["ord_00000001"]);
    const byAccount = search(base, "NORTHWIND")
      .map((x) => x.kind)
      .sort();
    expect(byAccount).toEqual(["account", "contract", "order", "task"]);
  });

  it("every word must match, in any order", () => {
    expect(search(base, "analytics ord").map((x) => x.id)).toEqual(["ord_00000001"]);
    expect(search(base, "analytics zzz")).toEqual([]);
  });

  it("ranks exact and prefix label matches ahead of detail matches", () => {
    const r = search(base, "ctr-0001");
    expect(r[0]!.label).toBe("CTR-0001");
    const prefix = search(base, "pine");
    expect(prefix[0]!.kind).toBe("product"); // label starts with it; the order only mentions it in a line
  });

  it("finds products by SKU and links to the catalog", () => {
    expect(search(base, "pc-anl")[0]).toMatchObject({
      kind: "product",
      href: "/quote-to-cash/catalog/pinecrest-analytics",
    });
  });

  it("caps the result count", () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      order(
        `ord_${String(i).padStart(8, "0")}`,
        `ORD-${i}`,
        "acc_00000001",
        "2026-01-01T00:00:00Z",
      ),
    );
    expect(search({ ...base, orders: many }, "ord")).toHaveLength(MAX_RESULTS);
  });
});

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/search")),
  ...(await import("@/lib/api/endpoints/bin")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

describe("search API", () => {
  let cookie = "";
  beforeEach(async () => {
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
  });
  async function call(
    endpoint: Parameters<typeof toRoute>[0],
    method: string,
    url: string,
    body?: unknown,
    params: Record<string, string> = {},
  ) {
    __resetMemoryLimiter();
    const res = await toRoute(endpoint)(
      new Request(`http://localhost${url}`, {
        method,
        headers: { cookie, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { params: Promise.resolve(params) },
    );
    return { status: res.status, body: (await res.json()) as any };
  }

  it("searches this session's records, hides deleted ones and validates the query", async () => {
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    const hit = await call(ep.searchEndpoint, "GET", `/api/v1/search?q=${o.number}`);
    expect(hit.body.data.map((r: any) => r.id)).toContain(o.id);
    await call(ep.deleteOrderEndpoint, "DELETE", `/api/v1/orders/${o.id}`, undefined, { id: o.id });
    const gone = await call(ep.searchEndpoint, "GET", `/api/v1/search?q=${o.number}`);
    expect(gone.body.data.map((r: any) => r.id)).not.toContain(o.id);
    expect(
      (await call(ep.searchEndpoint, "GET", `/api/v1/search?q=${"x".repeat(81)}`)).status,
    ).toBe(422);
    expect((await call(ep.searchEndpoint, "GET", "/api/v1/search?bogus=1")).status).toBe(422);
  });

  it("does not see another session's records", async () => {
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    const r = await call(
      ep.searchEndpoint,
      "GET",
      `/api/v1/search?q=${encodeURIComponent(a.name)}`,
    );
    expect(r.body.data.filter((x: any) => x.kind === "account")).toHaveLength(0);
  });
});
