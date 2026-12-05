import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

/**
 * P2-12: a confirmation belongs to the device and the person that asked for it. On a shared workspace
 * another device, or the same device running as someone else, cannot confirm it.
 */

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/access")),
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/chat")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { getStore } = await import("@/lib/store");
const { buildTools } = await import("@/lib/chat/tools");

let sid = "";
let sidCookie = "";
const A = newSessionId();
const B = newSessionId();
beforeEach(async () => {
  __resetMemoryLimiter();
  sid = newSessionId();
  sidCookie = `sid=${await signSessionId(sid, "s".repeat(40))}`;
});

async function call(
  did: string,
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
      headers: { cookie: `${sidCookie}; did=${did}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  );
  return { status: res.status, body: (await res.json()) as any };
}

const runAs = (did: string, user: string) =>
  call(did, ep.putAccess, "PUT", "/api/v1/access", { user, sets: [] });
const decide = (did: string, id: string, decision: "confirm" | "cancel") =>
  call(did, ep.decideChatAction, "POST", `/api/v1/chat/actions/${id}`, { decision }, { id });

/** Device A, running as Avery Chen, asks the assistant for a 10% discount on a draft order. */
async function askOnA() {
  await runAs(A, "u_rep1");
  const account = (await call(A, ep.createAccount, "POST", "/api/v1/accounts", {})).body;
  const order = (await call(A, ep.createOrder, "POST", "/api/v1/orders", { accountId: account.id }))
    .body;
  await call(
    A,
    ep.addOrderLine,
    "POST",
    `/api/v1/orders/${order.id}/lines`,
    { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
    { id: order.id },
  );
  const tools = buildTools(
    { sid, did: A, ip: "203.0.113.77", store: getStore(), emit: () => undefined },
    { n: 0 },
  ) as Record<string, any>;
  const out = await tools.adjust_order_pricing.execute(
    { orderId: order.id, discountPercent: 10 },
    {},
  );
  expect(out).toMatchObject({ ok: true, status: 202 });
  return out.pending.actionId as string;
}

describe("only whoever asked can confirm", () => {
  it("another device on the workspace is refused, and the action stays open for the asker", async () => {
    const id = await askOnA();
    await runAs(B, "u_rep1");
    const r = await decide(B, id, "confirm");
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("wrong_device");
    expect(r.body.error.details.status).toBe("pending");
    expect((await decide(A, id, "confirm")).status).toBe(200);
  });

  it("the same device running as someone else is refused until it switches back", async () => {
    const id = await askOnA();
    await runAs(A, "u_mgr");
    const r = await decide(A, id, "confirm");
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("wrong_signer");
    expect(r.body.error.message).toContain("running as Avery Chen");
    await runAs(A, "u_rep1");
    const ok = await decide(A, id, "confirm");
    expect(ok.status).toBe(200);
    expect(ok.body.action.status).toBe("confirmed");
  });

  it("anyone on the workspace can still cancel it", async () => {
    const id = await askOnA();
    const r = await decide(B, id, "cancel");
    expect(r.status).toBe(200);
    expect(r.body.action.status).toBe("cancelled");
  });
});
