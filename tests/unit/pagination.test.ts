import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Review finding P2-5: lists are paginated with an opaque cursor, the order list carries summaries
 * instead of lines, and a session cannot store more than 4 MB, so no response grows without bound.
 */

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
vi.stubEnv("DEMO_PRELOAD", "0");

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/assets")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { getStore } = await import("@/lib/store");
const { paginate, encodeCursor } = await import("@/lib/data/page");
const { generateAccountFields } = await import("@/lib/accounts/generate");
const { putRecord, deleteRecord, MAX_BYTES_PER_SESSION } = await import("@/lib/data/records");

let sid = "";
let cookie = "";
beforeEach(async () => {
  sid = newSessionId();
  cookie = `sid=${await signSessionId(sid, "s".repeat(40))}`;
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

const row = (
  i: number,
  createdAt = `2026-12-01T00:00:${String(i % 60).padStart(2, "0")}.000Z`,
) => ({
  id: `acc_${String(i).padStart(8, "0")}`,
  createdAt,
});

describe("paginate", () => {
  it("walks every row once, oldest first, ties broken by id", () => {
    // Ten rows share one timestamp, so the id decides their order.
    const rows = Array.from({ length: 25 }, (_, i) =>
      row(
        i,
        i < 10 ? "2026-12-01T00:00:00.000Z" : `2026-12-01T00:01:${String(i).padStart(2, "0")}.000Z`,
      ),
    ).reverse();
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = paginate(rows, { limit: 7, cursor });
      expect(page.data.length).toBeLessThanOrEqual(7);
      seen.push(...page.data.map((r) => r.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual(rows.map((r) => r.id).sort());
  });

  it("a row added or deleted between pages does not shift the next page", () => {
    const rows = Array.from({ length: 10 }, (_, i) => row(i));
    const first = paginate(rows, { limit: 4 });
    const changed = [...rows.slice(1), row(50, "2026-12-01T00:00:59.500Z")]; // first row gone, one new
    const second = paginate(changed, { limit: 4, cursor: first.nextCursor! });
    expect(second.data.map((r) => r.id)).toEqual(rows.slice(4, 8).map((r) => r.id));
  });

  it("the last page says so", () => {
    const rows = Array.from({ length: 4 }, (_, i) => row(i));
    expect(paginate(rows, { limit: 4 }).nextCursor).toBeNull();
    expect(paginate(rows, { limit: 3 }).nextCursor).toBe(encodeCursor(rows[2]!));
  });
});

describe("list endpoints", () => {
  async function seedAccounts(n: number) {
    const store = getStore();
    const fields: Record<string, string> = {};
    for (let i = 0; i < n; i++) {
      const r = row(
        i,
        `2026-12-01T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}.000Z`,
      );
      // Whole accounts: list responses are checked against the documented Account schema.
      fields[r.id] = JSON.stringify({
        ...generateAccountFields(`seed${i}`),
        ...r,
        name: `Account ${i}`,
        seed: `seed${i}`,
        rev: 1,
        updatedAt: r.createdAt,
      });
    }
    await store.hset(`s:${sid}:account`, fields);
    await store.hset(`s:${sid}:meta`, { boot: "done", seeded: "1" });
  }

  it("return 100 by default with a cursor to the rest, and take a smaller limit", async () => {
    await seedAccounts(130);
    const first = await call(ep.listAccounts, "GET", "/api/v1/accounts");
    expect(first.status).toBe(200);
    expect(first.body.data).toHaveLength(100);
    const rest = await call(
      ep.listAccounts,
      "GET",
      `/api/v1/accounts?cursor=${first.body.nextCursor}`,
    );
    expect(rest.body.data).toHaveLength(30);
    expect(rest.body.nextCursor).toBeNull();
    const ids = [...first.body.data, ...rest.body.data].map((a: any) => a.id);
    expect(new Set(ids).size).toBe(130);
    const small = await call(ep.listAccounts, "GET", "/api/v1/accounts?limit=5");
    expect(small.body.data).toHaveLength(5);
  });

  it("refuse a limit out of range, a bad cursor and unknown parameters", async () => {
    for (const q of ["limit=0", "limit=101", "limit=ten", "cursor=***", "page=2"]) {
      const r = await call(ep.listAccounts, "GET", `/api/v1/accounts?${q}`);
      expect(r.status, q).toBe(422);
    }
    const forged = await call(ep.listAccounts, "GET", "/api/v1/accounts?cursor=bm90LWEtY3Vyc29y");
    expect(forged.status).toBe(422);
    expect(forged.body.error.details.fieldErrors.cursor).toEqual(["Invalid cursor"]);
  });

  it("the order list carries summaries: line count and net total, no lines", async () => {
    const acc = (await call(ep.createAccount, "POST", "/api/v1/accounts", { seed: "Tallgrass" }))
      .body;
    const order = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: acc.id }))
      .body;
    __resetMemoryLimiter();
    const line = await toRoute(ep.addOrderLine)(
      new Request(`http://localhost/api/v1/orders/${order.id}/lines`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ productId: "pinecrest-analytics", qty: 10, termMonths: 12 }),
      }),
      { params: Promise.resolve({ id: order.id }) },
    );
    expect(line.status).toBe(201);
    const full = ((await line.json()) as any).lines;
    const [summary] = (await call(ep.listOrders, "GET", "/api/v1/orders")).body.data;
    expect(summary.lines).toBeUndefined();
    expect(summary.lineCount).toBe(1);
    expect(summary.netMinor).toBe(full[0].pricing.netTotalMinor);
    expect(summary.number).toBe(order.number);
  });
});

describe("storage cap", () => {
  const ctx = () => ({ sid, store: getStore() }) as Parameters<typeof putRecord>[0];
  const big = (id: string, kb: number) => ({
    id,
    createdAt: "2026-12-01T00:00:00.000Z",
    title: "x".repeat(kb * 1024),
  });

  it("refuses a write that would take the session past 4 MB, and a delete frees the space", async () => {
    const perRecord = 900;
    const fits = Math.floor(MAX_BYTES_PER_SESSION / 1024 / perRecord);
    for (let i = 0; i < fits; i++)
      await putRecord(ctx(), "note", big(`nte_big${i}`, perRecord), true);
    await expect(putRecord(ctx(), "note", big("nte_over", perRecord), true)).rejects.toMatchObject({
      status: 409,
      code: "limit_reached",
    });
    expect(await getStore().hget(`s:${sid}:note`, "nte_over")).toBeNull();
    await deleteRecord(ctx(), "note", "nte_big0");
    await putRecord(ctx(), "note", big("nte_over", perRecord), true);
  });

  it("counts a session that already holds data from what it holds", async () => {
    // Written straight to the store, as by an older version: the counter starts from these.
    const fields: Record<string, string> = {};
    for (let i = 0; i < 4; i++) fields[`nte_old${i}`] = JSON.stringify(big(`nte_old${i}`, 1000));
    await getStore().hset(`s:${sid}:note`, fields);
    await expect(putRecord(ctx(), "note", big("nte_new", 200), true)).rejects.toMatchObject({
      code: "limit_reached",
    });
    await putRecord(ctx(), "note", big("nte_small", 50), true);
  });

  it("growing a record counts only the growth", async () => {
    await putRecord(ctx(), "note", big("nte_grow", 3000), true);
    const raw = await getStore().hget(`s:${sid}:note`, "nte_grow");
    const c = ctx();
    c.reads = new Map([["note:nte_grow", raw!]]);
    await putRecord(c, "note", big("nte_grow", 3500), false);
    await expect(putRecord(ctx(), "note", big("nte_more", 700), true)).rejects.toMatchObject({
      code: "limit_reached",
    });
  });
});
