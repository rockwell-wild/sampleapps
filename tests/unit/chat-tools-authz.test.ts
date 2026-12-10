import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

/**
 * The assistant reads and acts as the profile the visitor runs as: a tool cannot show a record the app
 * would refuse to open, and never shows a confirmation card for an action Confirm would refuse.
 */

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/access")),
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/contracts")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { getStore } = await import("@/lib/store");
const { buildTools } = await import("@/lib/chat/tools");
const { listPending, updatePending } = await import("@/lib/chat/history");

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

/** Runs one assistant tool in this session, as whoever the session currently runs as. */
async function tool(name: string, input: unknown): Promise<any> {
  const sid = cookie.slice(4).split(".")[0]!;
  const tools = buildTools(
    { sid, ip: "203.0.113.77", store: getStore(), emit: () => undefined },
    { n: 0 },
  ) as Record<string, any>;
  return tools[name].execute(input, {});
}

/** A draft order with one line, created by whoever the session runs as. */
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
  return order.id as string;
}

async function approvedContract() {
  const orderId = await draftOrder();
  const c = (await call(ep.createContract, "POST", "/api/v1/contracts", { orderId })).body;
  for (const to of ["in_review", "approved"])
    await call(
      ep.transitionContract,
      "POST",
      `/api/v1/contracts/${c.id}/transition`,
      { to },
      { id: c.id },
    );
  return { orderId, contractId: c.id as string };
}

describe("assistant tools read and act as the visitor's profile", () => {
  it("a profile that cannot see orders cannot read one through the assistant", async () => {
    const orderId = await draftOrder();
    expect(await tool("check_deal_health", { orderId, discountPercent: 10 })).toMatchObject({
      ok: true,
    });
    await as("u_sup");
    for (const [name, input] of [
      ["check_deal_health", { orderId, discountPercent: 10 }],
      ["list_contract_terms", { orderId }],
      ["adjust_order_pricing", { orderId, discountPercent: 10 }],
    ] as const) {
      const out = await tool(name, input);
      expect(out, name).toMatchObject({ ok: false, status: 403, error: { code: "forbidden" } });
      expect(out.error.message, name).toContain("Customer Support is not allowed");
      expect(JSON.stringify(out), name).not.toContain("pinecrest");
    }
  });

  it("no confirmation card for a change the profile cannot make", async () => {
    const { orderId, contractId } = await approvedContract();
    const other = await draftOrder();
    await as("u_ro");
    for (const [name, input] of [
      ["adjust_order_pricing", { orderId: other, discountPercent: 10 }],
      ["sign_contract", { contractId, typedName: "Pat Example" }],
      ["invite_reviewer", { contractId, name: "Robin Example", email: "robin@reviewer.example" }],
    ] as const) {
      const out = await tool(name, input);
      expect(out, name).toMatchObject({ ok: false, status: 403 });
      expect(out.pending, name).toBeUndefined();
    }
    // reading is still fine for Read Only
    expect(await tool("list_contract_terms", { orderId })).toMatchObject({ ok: true });
  });

  it("no confirmation card for a colleague's record; the owner and a manager get one", async () => {
    await as("u_rep1");
    const orderId = await draftOrder();
    await as("u_rep2");
    const refused = await tool("adjust_order_pricing", { orderId, discountPercent: 10 });
    expect(refused).toMatchObject({ ok: false, status: 403 });
    expect(refused.error.message).toContain("only the owner or a manager can change it");
    expect(refused.pending).toBeUndefined();
    // a colleague may still read it
    expect(await tool("check_deal_health", { orderId, discountPercent: 10 })).toMatchObject({
      ok: true,
    });
    for (const user of ["u_rep1", "u_mgr"]) {
      await as(user);
      const out = await tool("adjust_order_pricing", { orderId, discountPercent: 10 });
      expect(out, user).toMatchObject({ ok: true, status: 202 });
      expect(out.pending, user).toBeDefined();
      // One open confirmation per deal: cancel it before the next profile asks.
      const sid = cookie.slice(4).split(".")[0]!;
      for (const p of await listPending(getStore(), sid))
        if (p.status === "pending")
          await updatePending(getStore(), sid, { ...p, status: "cancelled" });
    }
  });

  it("amendment requests need the amendment permissions", async () => {
    const { contractId } = await approvedContract();
    await as("u_sup");
    for (const name of ["amend_contract", "amend_lines"]) {
      const input =
        name === "amend_contract"
          ? { contractId }
          : { contractId, ops: [{ op: "remove", assetId: "ast_zzzzzzzz" }] };
      const out = await tool(name, input);
      expect(out, name).toMatchObject({ ok: false, status: 403 });
      expect(out.pending, name).toBeUndefined();
    }
  });
});

describe("assistant tools never read the store directly", () => {
  const dir = path.resolve(__dirname, "../../lib/chat/tools");
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts"));

  it("covers every tool module", () => {
    expect(files).toContain("index.ts");
    expect(files.length).toBeGreaterThan(5);
  });

  it.each(files)("lib/chat/tools/%s reads records only through readAs or handler calls", (f) => {
    const src = readFileSync(path.join(dir, f), "utf8");
    expect(src).not.toMatch(/\bgetRecord\s*[<(]/);
    expect(src).not.toMatch(/\blistRecords\s*[<(]/);
    expect(src).not.toMatch(/\.store\.(get|hget|hgetall|keys)\b/);
  });
});
