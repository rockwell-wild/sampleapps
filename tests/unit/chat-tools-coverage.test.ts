import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

/**
 * The assistant tools no test named before (review finding P2-20). Each write tool gets the happy path,
 * a refusal as Read Only, and invalid input; each read tool its happy path and what it leaves out.
 */

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/access")),
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/contracts")),
  ...(await import("@/lib/api/endpoints/obligations")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { getStore } = await import("@/lib/store");
const { buildTools } = await import("@/lib/chat/tools");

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

const as = (user: string) => call(ep.putAccess, "PUT", "/api/v1/access", { user, sets: [] });

function tools(): Record<string, any> {
  const sid = cookie.slice(4).split(".")[0]!;
  return buildTools(
    { sid, ip: "203.0.113.78", store: getStore(), emit: () => undefined },
    { n: 0 },
  ) as Record<string, any>;
}
const tool = (name: string, input: unknown): Promise<any> => tools()[name].execute(input, {});
/** What the model may send: the tool's own input schema, checked before execute runs. */
const accepts = (name: string, input: unknown) =>
  tools()[name].inputSchema.safeParse(input).success as boolean;

async function draftOrder() {
  const account = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
  const order = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: account.id }))
    .body;
  await call(
    ep.addOrderLine,
    "POST",
    `/api/v1/orders/${order.id}/lines`,
    { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
    { id: order.id },
  );
  return { accountId: account.id as string, orderId: order.id as string };
}

describe("change_owner", () => {
  it("moves an account and, with cascade, its orders; Read Only is refused; bad input never runs", async () => {
    const { accountId, orderId } = await draftOrder();
    const out = await tool("change_owner", {
      kind: "account",
      id: accountId,
      owner: "u_rep2",
      cascade: true,
    });
    expect(out).toMatchObject({ ok: true, data: { owner: "Riley Okafor" } });
    expect(out.data.moved).toBeGreaterThanOrEqual(1);
    const order = await call(ep.getOrder, "GET", `/api/v1/orders/${orderId}`, undefined, {
      id: orderId,
    });
    expect(order.body.ownerId).toBe("u_rep2");

    await as("u_ro");
    const refused = await tool("change_owner", { kind: "order", id: orderId, owner: "u_rep1" });
    expect(refused).toMatchObject({ ok: false, status: 403 });
    expect(refused.error.message).toContain("Read Only is not allowed");

    expect(accepts("change_owner", { kind: "order", id: orderId, owner: "u_ro" })).toBe(false);
    expect(accepts("change_owner", { kind: "task", id: orderId, owner: "u_rep1" })).toBe(false);
    expect(accepts("change_owner", { kind: "order", id: "x", owner: "u_rep1" })).toBe(false);
  });
});

describe("resolve_change", () => {
  it("accepts a tracked change; Read Only is refused; an unknown change is a 404", async () => {
    const { orderId } = await draftOrder();
    const c = (await call(ep.createContract, "POST", "/api/v1/contracts", { orderId })).body;
    const s = await call(
      ep.suggestEdit,
      "POST",
      `/api/v1/contracts/${c.id}/suggestions`,
      { find: "Fees are non-cancellable", replace: "Fees are cancellable" },
      { id: c.id },
    );
    expect(s.status).toBe(201);

    await as("u_ro");
    const refused = await tool("resolve_change", {
      contractId: c.id,
      changeId: s.body.changeId,
      action: "accept",
    });
    expect(refused).toMatchObject({ ok: false, status: 403 });

    await as("u_admin");
    const missing = await tool("resolve_change", {
      contractId: c.id,
      changeId: "chg_missing",
      action: "accept",
    });
    expect(missing).toMatchObject({ ok: false, status: 404 });
    const out = await tool("resolve_change", {
      contractId: c.id,
      changeId: s.body.changeId,
      action: "accept",
    });
    expect(out).toMatchObject({ ok: true, data: { id: c.id } });
    const read = await tool("read_contract", { contractId: c.id });
    expect(read.data.pendingChanges).toBe(0);
    expect(read.data.text).toContain("Fees are cancellable");

    expect(accepts("resolve_change", { contractId: c.id, changeId: "x", action: "approve" })).toBe(
      false,
    );
    expect(accepts("resolve_change", { contractId: c.id, changeId: "a b", action: "accept" })).toBe(
      false,
    );
  });
});

describe("obligations", () => {
  it("update_obligation changes status and owner, list_obligations shows it; Read Only cannot change it", async () => {
    const { orderId } = await draftOrder();
    const created = await tool("create_obligation", {
      title: "Send the onboarding plan",
      kind: "order",
      id: orderId,
    });
    expect(created).toMatchObject({ ok: true });
    const list = await tool("list_obligations", { kind: "order", id: orderId });
    expect(list.ok).toBe(true);
    const ob = list.data.obligations.find(
      (o: { title: string }) => o.title === "Send the onboarding plan",
    );
    // Options the assistant leaves out keep their defaults (they used to be stored as missing).
    expect(ob).toMatchObject({ type: "other", owner: "Account manager" });

    const out = await tool("update_obligation", { obligationId: ob.id, status: "in_progress" });
    expect(out).toMatchObject({ ok: true, data: { status: "in_progress" } });
    const again = await tool("list_obligations", {});
    // A status-only update leaves the owner alone (it used to wipe it).
    expect(again.data.obligations.find((o: { id: string }) => o.id === ob.id)).toMatchObject({
      status: "in_progress",
      owner: "Account manager",
    });

    await as("u_ro");
    const refused = await tool("update_obligation", { obligationId: ob.id, status: "done" });
    expect(refused).toMatchObject({ ok: false, status: 403 });

    expect(accepts("update_obligation", { obligationId: ob.id, status: "finished" })).toBe(false);
    expect(accepts("update_obligation", { obligationId: ob.id, dueDate: "next week" })).toBe(false);
    expect(accepts("update_obligation", { obligationId: "obl_1" })).toBe(false);
  });
});

describe("read tools", () => {
  it("get_product summarizes the pricing rules without the configuration model", async () => {
    const out = await tool("get_product", { productId: "pinecrest-analytics" });
    expect(out).toMatchObject({ ok: true, data: { id: "pinecrest-analytics" } });
    expect(Object.keys(out.data)).not.toContain("config");
    expect(await tool("get_product", { productId: "no-such-product" })).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(accepts("get_product", { productId: "../etc" })).toBe(false);
  });

  it("list_reports lists reports, dashboards and report types, and Read Only may read them", async () => {
    const out = await tool("list_reports", {});
    expect(out.ok).toBe(true);
    expect(out.data.reports.length).toBeGreaterThan(0);
    expect(out.data.dashboards.length).toBeGreaterThan(0);
    expect(out.data.reportTypes.length).toBeGreaterThan(0);
    await as("u_ro");
    expect(await tool("list_reports", {})).toMatchObject({ ok: true });
    expect(accepts("list_reports", { extra: 1 })).toBe(false);
  });
});

describe("every tool", () => {
  it("is named in at least one unit test", () => {
    const dir = path.join(process.cwd(), "tests/unit");
    const source = readdirSync(dir)
      .filter((f) => /\.test\.tsx?$/.test(f))
      .map((f) => readFileSync(path.join(dir, f), "utf8"))
      .join("\n");
    const untested = Object.keys(tools()).filter((name) => !source.includes(`"${name}"`));
    expect(untested).toEqual([]);
  });
});

describe("arrange_order_lines", () => {
  async function threeLines() {
    const { orderId } = await draftOrder();
    for (const productId of ["tidewell-growth", "pinecrest-workflow"]) {
      const r = await call(
        ep.addOrderLine,
        "POST",
        `/api/v1/orders/${orderId}/lines`,
        productId === "tidewell-growth"
          ? { productId, qty: 25, termMonths: 36 }
          : { productId, qty: 5, termMonths: 12 },
        { id: orderId },
      );
      expect(r.status, JSON.stringify(r.body.error)).toBe(201);
    }
    const o = await call(ep.getOrder, "GET", `/api/v1/orders/${orderId}`, undefined, {
      id: orderId,
    });
    return { orderId, lines: o.body.lines as Array<{ id: string; productName: string }> };
  }

  it("groups, moves and ungroups by name without changing prices; Read Only is refused; bad input never runs", async () => {
    const { orderId, lines } = await threeLines();
    const before = (
      await call(ep.getOrder, "GET", `/api/v1/orders/${orderId}`, undefined, { id: orderId })
    ).body;
    expect(lines.length).toBeGreaterThanOrEqual(3);

    const grouped = await tool("arrange_order_lines", {
      orderId,
      action: "group",
      lines: [lines[0]!.id, lines[2]!.id],
      group: "Core",
    });
    expect(grouped).toMatchObject({ ok: true });
    expect(grouped.data.lines.filter((l: any) => l.group === "Core")).toHaveLength(2);

    const top = await tool("arrange_order_lines", {
      orderId,
      action: "move",
      lines: [lines[1]!.id],
      to: "top",
    });
    expect(top.data.lines[0].lineId).toBe(lines[1]!.id);

    const un = await tool("arrange_order_lines", {
      orderId,
      action: "ungroup",
      lines: [lines[0]!.id],
    });
    expect(un.data.lines.find((l: any) => l.lineId === lines[0]!.id).group).toBeNull();

    const after = (
      await call(ep.getOrder, "GET", `/api/v1/orders/${orderId}`, undefined, { id: orderId })
    ).body;
    expect(after.lines.map((l: any) => l.pricing.netTotalMinor).sort()).toEqual(
      before.lines.map((l: any) => l.pricing.netTotalMinor).sort(),
    );

    expect(
      await tool("arrange_order_lines", { orderId, action: "group", lines: [lines[0]!.id] }),
    ).toMatchObject({ ok: false, status: 422 });
    expect(
      await tool("arrange_order_lines", { orderId, action: "ungroup", lines: ["nope-nothing"] }),
    ).toMatchObject({ ok: false, status: 404 });
    expect(
      await tool("arrange_order_lines", {
        orderId,
        action: "move",
        lines: [lines[0]!.id, lines[1]!.id],
        to: "top",
      }),
    ).toMatchObject({ ok: false, status: 422 });
    expect(accepts("arrange_order_lines", { orderId, action: "sort", lines: ["a"] })).toBe(false);
    expect(accepts("arrange_order_lines", { orderId, action: "ungroup", lines: [] })).toBe(false);

    await as("u_ro");
    const refused = await tool("arrange_order_lines", {
      orderId,
      action: "ungroup",
      lines: [lines[0]!.id],
    });
    expect(refused).toMatchObject({ ok: false, status: 403 });
  });

  it("refuses, rather than undoes, a change made between its read and its write", async () => {
    const { orderId, lines } = await threeLines();
    const store = getStore();
    const hget = store.hget.bind(store);
    let raced = false;
    // Right after the tool reads the order, another device groups two lines.
    const spy = vi.spyOn(store, "hget").mockImplementation(async (k: string, f: string) => {
      const v = await hget(k, f);
      if (!raced && f === orderId) {
        raced = true;
        spy.mockRestore();
        const other = await call(
          ep.arrangeOrderLines,
          "PATCH",
          `/api/v1/orders/${orderId}/arrange`,
          { order: lines.map((l) => l.id), groups: { [lines[0]!.id]: "Other device" } },
          { id: orderId },
        );
        expect(other.status).toBe(200);
      }
      return v;
    });
    const out = await tool("arrange_order_lines", {
      orderId,
      action: "move",
      lines: [lines[2]!.id],
      to: "top",
    });
    expect(raced).toBe(true);
    expect(out).toMatchObject({ ok: false, status: 409 });
    const after = (
      await call(ep.getOrder, "GET", `/api/v1/orders/${orderId}`, undefined, { id: orderId })
    ).body;
    expect(after.lines[0].group).toBe("Other device");
    expect(after.lines.map((l: { id: string }) => l.id)).toEqual(lines.map((l) => l.id));
  });

  it("is refused once the order has a contract", async () => {
    const { orderId, lines } = await threeLines();
    await call(ep.createContract, "POST", "/api/v1/contracts", { orderId });
    const out = await tool("arrange_order_lines", {
      orderId,
      action: "ungroup",
      lines: [lines[0]!.id],
    });
    expect(out).toMatchObject({ ok: false, status: 409 });
  });
});
