import { beforeEach, describe, expect, it, vi } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

/**
 * A connected agent's hand-off to a person: the MCP build that needs a discount returns a review link,
 * and a person in another browser session reads the order, previews the discount and applies it through
 * the review endpoints. The agent then sees the discount on the order. Everything runs through the real
 * MCP route and the real API routes.
 */

const { POST: mcpPost } = await import("@/app/api/mcp/route");
const { toRoute } = await import("@/lib/api/endpoint");
const ep = await import("@/lib/api/endpoints/handoff");
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, readMcpSessionId, signSessionId, readSessionCookie } =
  await import("@/lib/session/sign");
const { suggestedDiscountBps, createHandoff, HANDOFF_ID_RE } =
  await import("@/lib/dealdesk/handoff");
const { getStore } = await import("@/lib/store");

const SECRET = "s".repeat(40);
let ipN = 0;

async function agent() {
  const ip = `203.0.113.${(ipN++ % 250) + 1}`;
  const seen: { sessionId: string | null } = { sessionId: null };
  const fetchFn = async (url: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("x-real-ip", ip);
    const res = await mcpPost(new Request(url, { ...init, headers }));
    const sid = res.headers.get("mcp-session-id");
    if (sid) seen.sessionId = sid;
    return res;
  };
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost:3000/api/mcp"), { fetch: fetchFn }),
  );
  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })).structuredContent as Record<string, any>;
  return { client, call, seen };
}

/** A person's own browser session, unrelated to the agent's workspace. */
async function person() {
  const cookie = `sid=${await signSessionId(newSessionId(), SECRET)}`;
  return async (
    def: Parameters<typeof toRoute>[0],
    url: string,
    id: string,
    body?: unknown,
  ): Promise<{ res: Response; body: any }> => {
    const res = await toRoute(def)(
      new Request(`http://localhost${url}`, {
        method: def.method,
        headers: { cookie, "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      { params: Promise.resolve({ id }) },
    );
    return { res, body: await res.json() };
  };
}

const deal = (discountAsk: Record<string, unknown>) => ({
  account: { name: "Lanternfield Robotics" },
  lines: [{ productHint: "Pinecrest Analytics", qty: 25, termMonths: 12, optionHints: [] }],
  discountAsk,
});

beforeEach(() => __resetMemoryLimiter());

describe("MCP hand-off to a person", () => {
  it("links a build that needs a discount to a review page where a person applies it", async () => {
    const a = await agent();
    const b = await a.call("build_quote_from_request", deal({ kind: "percent", percent: 25 }));
    expect(b.status).toBe("approval_required");
    expect(b.review.url).toMatch(
      /^http:\/\/localhost:3000\/quote-to-cash\/review\/[A-Za-z0-9_-]{22}$/,
    );
    expect(b.review.expiresInSeconds).toBe(86400);
    const id = String(b.review.url).split("/").pop()!;
    expect(HANDOFF_ID_RE.test(id)).toBe(true);
    const agentSid = (await readMcpSessionId(a.seen.sessionId!, SECRET))!;

    const send = await person();
    const view = await send(ep.getHandoff, `/api/v1/dealdesk/handoffs/${id}`, id);
    expect(view.res.status).toBe(200);
    expect(view.body).toMatchObject({
      id,
      status: "open",
      suggestedPercent: 25,
      order: {
        id: b.order.id,
        number: b.order.number,
        account: "Lanternfield Robotics",
        editable: true,
      },
      current: { percent: 0 },
      preview: { percent: 25, path: "approval" },
      applied: null,
    });
    expect(view.body.asks.join(" ")).toMatch(/Discount ask: 25% off/);
    expect(view.body.preview.net).not.toBe(view.body.current.net);
    // The agent's workspace id never reaches the browser.
    expect(JSON.stringify(view.body)).not.toContain(agentSid);

    const at10 = await send(ep.getHandoff, `/api/v1/dealdesk/handoffs/${id}?percent=10`, id);
    expect(at10.body.preview).toMatchObject({ percent: 10 });
    expect(at10.body.preview.path).not.toBe("approval");
    for (const bad of ["41", "10.123", "-1", "abc"])
      expect(
        (await send(ep.getHandoff, `/api/v1/dealdesk/handoffs/${id}?percent=${bad}`, id)).res
          .status,
        bad,
      ).toBe(422);

    // A price is never an input, and nothing has been applied yet.
    const priced = await send(ep.applyHandoff, `/api/v1/dealdesk/handoffs/${id}/apply`, id, {
      percent: 5,
      netTotal: 1,
    });
    expect(priced.res.status).toBe(422);
    expect(JSON.stringify(await a.call("get_order", { order: b.order.id }))).not.toMatch(
      /Negotiated discount/,
    );

    const applied = await send(ep.applyHandoff, `/api/v1/dealdesk/handoffs/${id}/apply`, id, {
      percent: 25,
    });
    expect(applied.res.status).toBe(200);
    expect(applied.body).toMatchObject({
      status: "applied",
      applied: { percent: 25 },
      current: { percent: 25, path: "approval", net: view.body.preview.net },
      preview: null,
    });
    // The agent sees the person's discount on its own order.
    const after = await a.call("get_order", { order: b.order.id });
    expect(JSON.stringify(after)).toMatch(/Negotiated discount/);

    // Opening moves this browser onto the agent's workspace, like joining with a code.
    const opened = await send(ep.openHandoff, `/api/v1/dealdesk/handoffs/${id}/open`, id);
    expect(opened.res.status).toBe(200);
    expect(opened.body).toEqual({ orderId: b.order.id });
    const set = opened.res.headers.get("set-cookie") ?? "";
    const value = /sid=([^;]+)/.exec(set)?.[1] ?? "";
    expect((await readSessionCookie(decodeURIComponent(value), SECRET))?.id).toBe(agentSid);
    await a.client.close();
  });

  it("gives no link when nothing needs a person, and refuses an unknown or malformed id", async () => {
    const a = await agent();
    const b = await a.call("build_quote_from_request", deal({ kind: "none" }));
    if (b.status === "ok") expect(b.review).toBeUndefined();
    await a.client.close();

    const send = await person();
    for (const id of ["A".repeat(22), "short", "../../x"]) {
      const r = await send(
        ep.getHandoff,
        `/api/v1/dealdesk/handoffs/${encodeURIComponent(id)}`,
        id,
      );
      expect(r.res.status, id).toBe(404);
      expect(r.body.error.code).toBe("not_found");
    }
  });

  it("refuses to apply once the order is gone", async () => {
    const h = await createHandoff(getStore(), {
      sid: newSessionId(),
      orderId: "ord_missing0",
      orderNumber: "ORD-0099",
      asks: [],
      explanation: "",
      suggestedBps: null,
    });
    const send = await person();
    const r = await send(ep.applyHandoff, `/api/v1/dealdesk/handoffs/${h.id}/apply`, h.id, {
      percent: 5,
    });
    expect(r.res.status).toBe(410);
  });
});

describe("suggestedDiscountBps", () => {
  const order = {
    currency: "USD",
    lines: [],
  } as never;
  it("caps a percent ask at the negotiated limit and has none for other asks", () => {
    expect(suggestedDiscountBps({ kind: "percent", percent: 12.5 }, order)).toBe(1250);
    expect(suggestedDiscountBps({ kind: "percent", percent: 90 }, order)).toBe(4000);
    expect(suggestedDiscountBps({ kind: "none" }, order)).toBeNull();
    expect(
      suggestedDiscountBps(
        { kind: "target_total", targetTotal: { currency: "EUR", amountMinor: 100 } },
        order,
      ),
    ).toBeNull();
  });
});
