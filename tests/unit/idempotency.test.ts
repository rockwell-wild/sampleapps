import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Review finding P2-3: record numbers come from a counter that only goes up, so a delete never frees a
 * number, and a write sent again with the same `Idempotency-Key` returns the first response instead of
 * acting twice.
 */

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
vi.stubEnv("DEMO_PRELOAD", "0");

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/bin")),
  ...(await import("@/lib/api/endpoints/obligations")),
  ...(await import("@/lib/api/endpoints/workspace")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { getStore } = await import("@/lib/store");
const { SEQ, reserveNumbers } = await import("@/lib/data/sequence");
const { claimKey, settleKey, MAX_KEPT_BYTES, MAX_KEPT_PER_SESSION } =
  await import("@/lib/api/idempotency");

interface Device {
  sid: string;
  cookie: string;
  did: string;
}
const device = async (sid = newSessionId()): Promise<Device> => ({
  sid,
  cookie: `sid=${await signSessionId(sid, "s".repeat(40))}`,
  did: newSessionId(),
});

let a: Device;
beforeEach(async () => {
  a = await device();
});

async function call(
  d: Device,
  endpoint: Parameters<typeof toRoute>[0],
  method: string,
  url: string,
  body?: unknown,
  opts: { key?: string; params?: Record<string, string> } = {},
) {
  __resetMemoryLimiter();
  const res = await toRoute(endpoint)(
    new Request(`http://localhost${url}`, {
      method,
      headers: {
        cookie: `${d.cookie}; did=${d.did}`,
        "content-type": "application/json",
        ...(opts.key ? { "idempotency-key": opts.key } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve(opts.params ?? {}) },
  );
  return { status: res.status, body: (await res.json()) as any, headers: res.headers };
}

const account = async (d = a) =>
  (await call(d, ep.createAccount, "POST", "/api/v1/accounts", { seed: "Bluefin Labs" })).body;
const order = (accountId: string, key?: string, d = a) =>
  call(d, ep.createOrder, "POST", "/api/v1/orders", { accountId }, { key });
const orders = async (d = a) =>
  (await call(d, ep.listOrders, "GET", "/api/v1/orders")).body.data as unknown[];

describe("record numbers", () => {
  it("a deleted record's number is not given out again", async () => {
    const acc = await account();
    const first = (await order(acc.id)).body;
    const second = (await order(acc.id)).body;
    expect([first.number, second.number]).toEqual(["ORD-0001", "ORD-0002"]);
    const del = await call(
      a,
      ep.deleteOrderEndpoint,
      "DELETE",
      `/api/v1/orders/${second.id}`,
      undefined,
      {
        params: { id: second.id },
      },
    );
    expect(del.status).toBe(200);
    expect((await order(acc.id)).body.number).toBe("ORD-0003");
    // Purged from the bin as well: still not reused.
    await call(a, ep.binEmpty, "DELETE", "/api/v1/bin");
    expect((await order(acc.id)).body.number).toBe("ORD-0004");
  });

  it("requests at the same time get different numbers", async () => {
    const acc = await account();
    const made = await Promise.all(Array.from({ length: 6 }, () => order(acc.id)));
    const numbers = made.map((r) => r.body.number).sort();
    expect(new Set(numbers).size).toBe(6);
    expect(numbers).toEqual([
      "ORD-0001",
      "ORD-0002",
      "ORD-0003",
      "ORD-0004",
      "ORD-0005",
      "ORD-0006",
    ]);
  });

  it("the counter continues from the highest number already in use", async () => {
    const store = getStore();
    const t = new Date().toISOString();
    await store.hset(`s:${a.sid}:obligation`, {
      obl_aaaaaaaa: JSON.stringify({ id: "obl_aaaaaaaa", number: "OBL-0041", createdAt: t }),
    });
    const ctx = { sid: a.sid, store } as Parameters<typeof reserveNumbers>[0];
    expect(await reserveNumbers(ctx, SEQ.obligation)).toBe(42);
    expect(await reserveNumbers(ctx, SEQ.obligation, 3)).toBe(43);
    expect(await reserveNumbers(ctx, SEQ.obligation)).toBe(46);
  });
});

describe("Idempotency-Key", () => {
  it("a retry with the same key returns the first response and creates nothing", async () => {
    const acc = await account();
    const key = crypto.randomUUID();
    const first = await order(acc.id, key);
    const retry = await order(acc.id, key);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(retry.body).toEqual(first.body);
    expect(retry.headers.get("idempotent-replayed")).toBe("true");
    expect(first.headers.get("idempotent-replayed")).toBeNull();
    expect((await orders()).length).toBe(1);
  });

  it("without a key, or with a new key, each request acts", async () => {
    const acc = await account();
    await order(acc.id);
    await order(acc.id);
    await order(acc.id, crypto.randomUUID());
    expect((await orders()).length).toBe(3);
  });

  it("the same key for a different request is refused", async () => {
    const acc = await account();
    const other = await account();
    const key = crypto.randomUUID();
    await order(acc.id, key);
    const reused = await order(other.id, key);
    expect(reused.status).toBe(422);
    expect(reused.body.error.code).toBe("idempotency_key_reused");
    expect((await orders()).length).toBe(1);
  });

  it("a refused request keeps nothing, so the same key can be sent again once fixed", async () => {
    const key = crypto.randomUUID();
    const missing = await order("acc_zzzzzzzz", key);
    expect(missing.status).toBe(404);
    const again = await order("acc_zzzzzzzz", key);
    expect(again.status).toBe(404);
    expect(again.headers.get("idempotent-replayed")).toBeNull();
  });

  it("two requests with one key at once act once", async () => {
    const acc = await account();
    const key = crypto.randomUUID();
    const both = await Promise.all([order(acc.id, key), order(acc.id, key)]);
    const ok = both.filter((r) => r.status === 201);
    const busy = both.filter((r) => r.status === 409);
    expect(ok.length + busy.length).toBe(2);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    for (const r of busy) expect(r.body.error.code).toBe("idempotency_in_progress");
    expect((await orders()).length).toBe(1);
  });

  it("keys belong to one browser: another device's key acts on its own", async () => {
    const acc = await account();
    const b = { ...a, did: newSessionId() };
    const key = crypto.randomUUID();
    await order(acc.id, key);
    const fromB = await order(acc.id, key, b);
    expect(fromB.status).toBe(201);
    expect(fromB.headers.get("idempotent-replayed")).toBeNull();
    expect((await orders()).length).toBe(2);
  });

  it("a malformed key is refused before anything happens", async () => {
    const acc = await account();
    for (const key of ["short", "has space in it", "x".repeat(129), "semi;colon;"]) {
      const r = await order(acc.id, key);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe("invalid_idempotency_key");
    }
    expect((await orders()).length).toBe(0);
  });

  it("a read ignores the header", async () => {
    const r = await call(a, ep.listOrders, "GET", "/api/v1/orders", undefined, { key: "x" });
    expect(r.status).toBe(200);
  });

  it("a lost join response can be retried: the code is spent, the replay moves the browser again", async () => {
    const shared = await call(a, ep.workspaceShare, "POST", "/api/v1/workspace/share");
    const b = await device();
    const key = crypto.randomUUID();
    const join = () =>
      call(
        b,
        ep.workspaceJoin,
        "POST",
        "/api/v1/workspace/join",
        { code: shared.body.code },
        { key },
      );
    const first = await join();
    expect(first.status).toBe(200);
    const retry = await join();
    expect(retry.status).toBe(200);
    expect(retry.headers.get("idempotent-replayed")).toBe("true");
    // Both answers move this browser to A's session. Compare the session id, not the signed value: a
    // cookie carries the second it was signed (id.iat.sig), and the replay signs it again.
    const sidOf = (cookie: string) => cookie.split(";")[0]!.replace(/^sid=/, "").split(".")[0];
    const moved = (h: Headers) => sidOf(h.get("set-cookie") ?? "");
    expect(moved(first.headers)).toBe(sidOf(a.cookie));
    expect(moved(retry.headers)).toBe(sidOf(a.cookie));
    expect(sidOf(a.cookie)).toBe(a.sid);
    // Without the key, the spent code is refused as before.
    const plain = await call(b, ep.workspaceJoin, "POST", "/api/v1/workspace/join", {
      code: shared.body.code,
    });
    expect(plain.status).toBe(404);
  });
});

describe("what is kept for a replay", () => {
  const ctx = () =>
    ({ sid: a.sid, did: a.did, store: getStore() }) as Parameters<typeof claimKey>[0];
  const req = { params: {}, input: { n: 1 } };

  it("a response too large to keep still blocks a repeat, without the body", async () => {
    const c = await claimKey(ctx(), "test.big", "key-big-0001", req);
    if (!("claim" in c)) throw new Error("expected a claim");
    await settleKey(ctx(), c.claim, { status: 200, body: { blob: "x".repeat(MAX_KEPT_BYTES) } });
    await expect(claimKey(ctx(), "test.big", "key-big-0001", req)).rejects.toMatchObject({
      status: 409,
      code: "idempotency_replay_unavailable",
    });
  });

  it("past the daily allowance, keys still block repeats but keep no body", async () => {
    for (let i = 0; i < MAX_KEPT_PER_SESSION; i++) {
      const c = await claimKey(ctx(), "test.many", `key-many-${i}`, req);
      if (!("claim" in c)) throw new Error("expected a claim");
      await settleKey(ctx(), c.claim, { status: 200, body: { i } });
    }
    expect(await claimKey(ctx(), "test.many", "key-many-0", req)).toMatchObject({
      replay: { status: 200, body: { i: 0 } },
    });
    const over = await claimKey(ctx(), "test.many", "key-many-over", req);
    if (!("claim" in over)) throw new Error("expected a claim");
    await settleKey(ctx(), over.claim, { status: 200, body: { i: "over" } });
    await expect(claimKey(ctx(), "test.many", "key-many-over", req)).rejects.toMatchObject({
      code: "idempotency_replay_unavailable",
    });
  });
});
