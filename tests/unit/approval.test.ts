import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/contracts")),
  ...(await import("@/lib/api/endpoints/activity")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { approvalState } = await import("@/lib/orders/approval");

describe("discount approval", () => {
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

  async function discounted(bps: number) {
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    const added = await call(
      ep.addOrderLine,
      "POST",
      `/api/v1/orders/${o.id}/lines`,
      { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
      { id: o.id },
    );
    const lineId = added.body.lines[0].id;
    await discount(o.id, lineId, bps);
    return { orderId: o.id as string, lineId: lineId as string };
  }
  const discount = (id: string, lineId: string, bps: number) =>
    call(
      ep.adjustOrderLine,
      "PATCH",
      `/api/v1/orders/${id}/lines/${lineId}`,
      { discountBps: bps, discountReason: "Competitive" },
      { id, lineId },
    );
  const decide = (id: string, action: string, comment?: string) =>
    call(
      ep.decideOrderApproval,
      "POST",
      `/api/v1/orders/${id}/approval`,
      { action, comment },
      { id },
    );
  const generate = (orderId: string) =>
    call(ep.createContract, "POST", "/api/v1/contracts", { orderId });
  const get = async (id: string) =>
    (await call(ep.getOrder, "GET", `/api/v1/orders/${id}`, undefined, { id })).body;

  it("a discount within the limit needs no approval", async () => {
    const { orderId } = await discounted(1500);
    expect(approvalState(await get(orderId))).toBe("not_required");
    expect((await decide(orderId, "request")).status).toBe(409);
    expect((await generate(orderId)).status).toBe(201);
  });

  it("blocks the contract until requested and approved", async () => {
    const { orderId } = await discounted(3000);
    expect(approvalState(await get(orderId))).toBe("required");
    const blocked = await generate(orderId);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe("approval_required");

    expect((await decide(orderId, "approve")).status).toBe(409); // nothing requested yet
    const req = await decide(orderId, "request", "Customer is switching vendors");
    expect(req.status).toBe(200);
    expect(approvalState(req.body)).toBe("pending");
    expect((await generate(orderId)).status).toBe(409);
    expect((await decide(orderId, "request")).status).toBe(409); // already pending

    const ok = await decide(orderId, "approve", "Fine");
    expect(approvalState(ok.body)).toBe("approved");
    expect(ok.body.approvals.map((a: any) => a.action)).toEqual(["requested", "approved"]);
    expect((await generate(orderId)).status).toBe(201);
  });

  it("changing an approved discount asks again; rejecting allows a new request", async () => {
    const { orderId, lineId } = await discounted(3000);
    await decide(orderId, "request");
    await decide(orderId, "approve");
    await discount(orderId, lineId, 3500);
    expect(approvalState(await get(orderId))).toBe("required");

    await decide(orderId, "request");
    const rej = await decide(orderId, "reject", "Too deep");
    expect(approvalState(rej.body)).toBe("rejected");
    expect((await generate(orderId)).status).toBe(409);
    expect(approvalState((await decide(orderId, "request")).body)).toBe("pending");

    // bringing the discount back under the limit clears the requirement
    await discount(orderId, lineId, 1000);
    expect(approvalState(await get(orderId))).toBe("not_required");
  });

  it("shows up in the order timeline and validates input", async () => {
    const { orderId } = await discounted(3000);
    await decide(orderId, "request", "Please");
    const tl = (await call(ep.activityEndpoint, "GET", `/api/v1/activity?kind=order&id=${orderId}`))
      .body.data;
    expect(tl.some((e: any) => e.title === "Discount approval requested")).toBe(true);
    expect((await decide(orderId, "nope")).status).toBe(422);
    expect((await decide(orderId, "request", "x".repeat(400))).status).toBe(422);
    expect((await decide("ord_zzzzzzzz", "request")).status).toBe(404);
  });
});
