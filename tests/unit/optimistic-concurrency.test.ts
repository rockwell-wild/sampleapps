import { readdirSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Review finding P2-4: every PATCH and PUT that edits a record takes an optional `rev`, and an update
 * is a compare-and-set, so two saves from the same version cannot both succeed and a write based on
 * a stale read never silently overwrites another.
 */

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

// A store that yields between operations, as Redis does over the network, so racing requests interleave.
// Yielding alone does not decide the order: session checks run on the crypto thread pool, so on a
// busy machine one request can finish its read and write before the other has read. A test that
// needs both reads first sets `holdCas` to the number of requests, and each compare-and-set waits
// until that many have arrived (each request reads before it compares).
const cas = { hold: 0, waiting: [] as (() => void)[] };
const holdCas = (n: number) => {
  cas.hold = n;
  cas.waiting = [];
};
{
  const { createMemoryStore: mk } = await import("@/lib/store/memory");
  const inner = mk();
  const slow = Object.fromEntries(
    Object.entries(inner).map(([k, f]) => [
      k,
      async (...args: unknown[]) => {
        await new Promise((r) => setTimeout(r, 0));
        if (k === "hsetIfEquals" && cas.hold > 0) {
          await new Promise<void>((release) => {
            cas.waiting.push(release);
            if (cas.waiting.length >= cas.hold) {
              cas.hold = 0;
              cas.waiting.forEach((r) => r());
            }
          });
        }
        return (f as (...a: unknown[]) => unknown)(...args);
      },
    ]),
  );
  (globalThis as { __memStore?: unknown }).__memStore = slow;
}

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/tasks")),
  ...(await import("@/lib/api/endpoints/obligations")),
  ...(await import("@/lib/api/endpoints/flows")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { createMemoryStore } = await import("@/lib/store/memory");

let cookie = "";
let sid = "";
beforeEach(async () => {
  __resetMemoryLimiter();
  sid = newSessionId();
  cookie = `sid=${await signSessionId(sid, "s".repeat(40))}`;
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

const statuses = (rs: { status: number }[]) => rs.map((r) => r.status).sort();
const task = async () =>
  (await call(ep.createTask, "POST", "/api/v1/tasks", { title: "Call the customer" })).body;
const patchTask = (id: string, body: unknown) =>
  call(ep.patchTask, "PATCH", `/api/v1/tasks/${id}`, body, { id });

describe("rev on records", () => {
  it("a new record starts at rev 1 and each update bumps it, for kinds that had no rev before", async () => {
    const t = await task();
    expect(t.rev).toBe(1);
    const a = await patchTask(t.id, { title: "Call the customer back" });
    expect(a.status).toBe(200);
    expect(a.body.rev).toBe(2);
    const b = await patchTask(t.id, { status: "done", rev: 2 });
    expect(b.status).toBe(200);
    expect(b.body.rev).toBe(3);
  });

  it("a stale rev is refused with 409 conflict and changes nothing", async () => {
    const t = await task();
    await patchTask(t.id, { title: "First edit" });
    const stale = await patchTask(t.id, { title: "From an old tab", rev: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("conflict");
    expect(stale.body.error.message).toMatch(/task was changed elsewhere/);
    const list = (await call(ep.listTasks, "GET", "/api/v1/tasks")).body.data as any[];
    expect(list.find((x) => x.id === t.id)?.title).toBe("First edit");
  });

  it("rev alone is not a change", async () => {
    const t = await task();
    expect((await patchTask(t.id, { rev: 1 })).status).toBe(422);
  });
});

describe("racing saves", () => {
  it("two saves from the same rev: exactly one succeeds (the read-then-write gap is closed)", async () => {
    const t = await task();
    const rs = await Promise.all([
      patchTask(t.id, { title: "Tab one", rev: 1 }),
      patchTask(t.id, { title: "Tab two", rev: 1 }),
    ]);
    expect(statuses(rs)).toEqual([200, 409]);
  });

  it("without rev, a write based on a read another request has overtaken is refused, not lost", async () => {
    const t = await task();
    holdCas(2);
    const rs = await Promise.all([
      patchTask(t.id, { title: "Tab one" }),
      patchTask(t.id, { note: "Tab two" }),
    ]);
    expect(statuses(rs)).toEqual([200, 409]);
  });

  it("order line edits from the same rev: one succeeds, and the order's rev moves once", async () => {
    const account = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: account.id }))
      .body;
    const added = await call(
      ep.addOrderLine,
      "POST",
      `/api/v1/orders/${o.id}/lines`,
      { productId: "pinecrest-analytics", qty: 10, termMonths: 12 },
      { id: o.id },
    );
    const rev = added.body.rev as number;
    const lineId = added.body.lines[0].id as string;
    const adjust = (discountBps: number) =>
      call(
        ep.adjustOrderLine,
        "PATCH",
        `/api/v1/orders/${o.id}/lines/${lineId}`,
        { discountBps, discountReason: "Multi-year", rev },
        { id: o.id, lineId },
      );
    expect(statuses(await Promise.all([adjust(500), adjust(900)]))).toEqual([200, 409]);
    const after = (
      await call(ep.getOrder, "GET", `/api/v1/orders/${o.id}`, undefined, { id: o.id })
    ).body;
    expect(after.rev).toBe(rev + 1);
  });
});

describe("compare-and-set in the store", () => {
  it("writes only when the field still holds the expected value", async () => {
    const s = createMemoryStore();
    await s.hset("h", { f: "a" });
    expect(await s.hsetIfEquals("h", "f", "b", "c")).toBe(false);
    expect(await s.hget("h", "f")).toBe("a");
    expect(await s.hsetIfEquals("h", "f", "a", "c")).toBe(true);
    expect(await s.hget("h", "f")).toBe("c");
    expect(await s.hsetIfEquals("h", "missing", "a", "c")).toBe(false);
  });
});

describe("every record edit takes rev", () => {
  // Run as and the navigation config are per-session settings replaced whole: the last write wins.
  const EXEMPT = new Set(["access.put", "admin.navigation.put"]);

  it("each PATCH and PUT endpoint accepts a rev and rejects a malformed one", async () => {
    const dir = path.resolve(__dirname, "../../lib/api/endpoints");
    const defs: { name: string; method: string; input?: any }[] = [];
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
      for (const v of Object.values(await import(path.join(dir, f))))
        if (v && typeof v === "object" && "method" in v && "name" in v) defs.push(v as any);
    }
    const edits = defs.filter((d) => ["PATCH", "PUT"].includes(d.method) && !EXEMPT.has(d.name));
    expect(edits.length).toBe(14);
    for (const d of edits) {
      const issues = d.input.safeParse({ rev: "x" }).error?.issues ?? [];
      const onRev = issues.filter((i: any) => i.path?.[0] === "rev");
      expect(onRev.length, d.name).toBeGreaterThan(0);
      expect(
        onRev.some((i: any) => i.code === "unrecognized_keys"),
        d.name,
      ).toBe(false);
    }
  });
});

describe("records saved before every kind had a rev", () => {
  it("count as rev 1, so the rev a client was shown is accepted", async () => {
    const { getStore } = await import("@/lib/store");
    const t = await task();
    const k = `s:${sid}:task`;
    const stored = JSON.parse((await getStore().hget(k, t.id))!);
    delete stored.rev;
    await getStore().hset(k, { [t.id]: JSON.stringify(stored) });
    const r = await patchTask(t.id, { title: "Edited", rev: 1 });
    expect(r.status).toBe(200);
    expect(r.body.rev).toBe(2);
  });
});

describe("automation inside the same request", () => {
  it("a flow that changes the record a rev-checked edit just saved is not refused", async () => {
    await call(ep.createFlow, "POST", "/api/v1/flows", {
      name: "Escalate when blocked",
      event: "obligation_status_changed",
      toStatus: "blocked",
      conditions: [],
      actions: [{ type: "set_priority", priority: "high" }],
    });
    const ob = (
      await call(ep.createObligationEndpoint, "POST", "/api/v1/obligations", {
        title: "Deliver the security review",
        type: "compliance",
      })
    ).body;
    const r = await call(
      ep.patchObligation,
      "PATCH",
      `/api/v1/obligations/${ob.id}`,
      { status: "blocked", rev: ob.rev },
      { id: ob.id },
    );
    expect(r.status).toBe(200);
    // The edit and the flow are two writes: the rev moved twice, and the flow's change stuck.
    expect(r.body.rev).toBe(ob.rev + 2);
    expect(r.body.priority).toBe("high");
  });
});
