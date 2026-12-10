import { beforeEach, describe, expect, it, vi } from "vitest";

/** Review finding P3-9: the smaller authorization gaps, and the reset rule for shared workspaces. */

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/access")),
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/tasks")),
  ...(await import("@/lib/api/endpoints/activity")),
  ...(await import("@/lib/api/endpoints/session")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { getStore } = await import("@/lib/store");
const { markShared } = await import("@/lib/workspace");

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
const as = (user: string) => call(ep.putAccess, "PUT", "/api/v1/access", { user, sets: [] });
const reset = () => call(ep.resetSession, "POST", "/api/v1/session/reset");

describe("Reset to blank", () => {
  it("is open on a workspace of one's own", async () => {
    await as("u_ro");
    expect((await reset()).status).toBe(200);
  });

  it("on a shared workspace needs setup rights, because it clears every device", async () => {
    await call(ep.createAccount, "POST", "/api/v1/accounts", {});
    await markShared({ sid, store: getStore() });
    await as("u_ro");
    const refused = await reset();
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toMatch(/shared/);
    // nothing was deleted
    await as("u_admin");
    expect((await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data.length).toBe(1);
    expect((await reset()).status).toBe(200);
  });
});

describe("records a profile cannot read stay out of timelines and task lists", () => {
  it("Customer Support sees an account's timeline and tasks without its orders", async () => {
    const account = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const order = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: account.id }))
      .body;
    await call(ep.createTask, "POST", "/api/v1/tasks", {
      title: "Chase the order",
      link: { kind: "order", id: order.id },
    });
    const timeline = () =>
      call(ep.activityEndpoint, "GET", `/api/v1/activity?kind=account&id=${account.id}`);
    const tasks = () => call(ep.listTasks, "GET", "/api/v1/tasks");

    // A rep sees the order everywhere.
    expect(JSON.stringify((await timeline()).body)).toContain(order.number);
    const repTasks = (await tasks()).body.data as any[];
    expect(repTasks.some((t) => t.source === "auto" && t.link?.kind === "order")).toBe(true);

    await as("u_sup");
    expect(JSON.stringify((await timeline()).body)).not.toContain(order.number);
    const supTasks = (await tasks()).body.data as any[];
    expect(supTasks.some((t) => t.link?.kind === "order")).toBe(false);
    const manual = supTasks.find((t) => t.title === "Chase the order");
    expect(manual).toBeDefined();
    expect(manual.link).toBeNull();
  });
});

describe("attribution", () => {
  it("approval history names the person Run as was set to, not a fixed label", async () => {
    const account = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const order = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: account.id }))
      .body;
    const added = await call(
      ep.addOrderLine,
      "POST",
      `/api/v1/orders/${order.id}/lines`,
      { productId: "pinecrest-analytics", qty: 10, termMonths: 12 },
      { id: order.id },
    );
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const lineId = added.body.lines[0].id as string;
    const adjusted = await call(
      ep.adjustOrderLine,
      "PATCH",
      `/api/v1/orders/${order.id}/lines/${lineId}`,
      { discountBps: 3000, discountReason: "Competitive" },
      { id: order.id, lineId },
    );
    expect(adjusted.status, JSON.stringify(adjusted.body)).toBe(200);
    const decide = (action: string) =>
      call(
        ep.decideOrderApproval,
        "POST",
        `/api/v1/orders/${order.id}/approval`,
        { action },
        {
          id: order.id,
        },
      );
    expect((await decide("request")).status).toBe(200);
    await as("u_mgr");
    const approved = await decide("approve");
    expect(approved.status).toBe(200);
    const actors = (approved.body.approvals as { actor: string }[]).map((a) => a.actor);
    expect(actors).toEqual(["Jordan Reyes", "Morgan Lee"]);
  });
});
