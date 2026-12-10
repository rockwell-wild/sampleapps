import { describe, expect, it, vi } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
// The eval runner builds in an empty workspace; so does this, so the oracle's account expectations hold.
vi.stubEnv("DEMO_PRELOAD", "0");

/**
 * The 12 smoke scenarios through MCP, with the mock driver standing in for the connecting client's model:
 * it reads the email (the same scripted extraction `npm run evals:mock` uses) and sends the structured
 * request to build_quote_from_request. The engine is the oracle, as in the deal desk evals: every line
 * net, the approval path and the policy decisions must match it. Where the chat would end with a
 * confirmation card for a discount, MCP must answer approval_required, and nothing may be applied.
 */

const { POST } = await import("@/app/api/mcp/route");
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { loadScenarios } = await import("@/lib/evals/load");
const { truthFor, renderEmail } = await import("@/lib/evals/truth");
const { priceExact, approvalCorrect, policyCorrect } = await import("@/lib/evals/scorers");
const { mockExtract } = await import("@/lib/dealdesk/mock-extract");
const { verify } = await import("@/lib/dealdesk/evidence");
const { sanitizePaste } = await import("@/lib/dealdesk/request");
const { getStore } = await import("@/lib/store");
const { runEndpoint } = await import("@/lib/chat/run");
const { getOrder } = await import("@/lib/api/endpoints/orders");
const { listAccounts } = await import("@/lib/api/endpoints/accounts");
const { listContracts } = await import("@/lib/api/endpoints/contracts");

type Any = any;

const smoke = loadScenarios().filter((s) => s.tags.includes("smoke"));

async function connect(ip: string) {
  const seen = { sid: "" };
  const client = new Client({ name: "mock-driver", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("http://localhost:3000/api/mcp"), {
      fetch: async (url, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-real-ip", ip);
        const res = await POST(new Request(url, { ...init, headers }));
        const id = res.headers.get("mcp-session-id");
        if (id) seen.sid = id.split(".")[0]!;
        return res;
      },
    }),
  );
  return { client, seen };
}

/** Reads the workspace back in process, as the eval runner does, to score what was stored. */
async function read<T>(sid: string, ep: unknown, params: Record<string, string> = {}) {
  const rc = { sid, ip: "203.0.113.250", store: getStore(), emit: () => undefined };
  const r = await runEndpoint(rc, ep as Any, undefined, params);
  return r.body as T;
}

describe("the smoke scenarios through MCP (mock driver)", () => {
  it("has the twelve smoke scenarios", () => expect(smoke).toHaveLength(12));

  it.each(smoke.map((s, i) => [s.id, s, i] as const))("%s", async (_id, s, i) => {
    __resetMemoryLimiter();
    const truth = truthFor(s);
    const { client, seen } = await connect(`203.0.113.${i + 1}`);

    for (const a of s.seed?.accounts ?? []) {
      const r = await client.callTool({ name: "find_or_create_account", arguments: { ...a } });
      expect(r.isError, JSON.stringify(r.content)).toBeFalsy();
    }

    // The client's model reads the email; the server never sees it.
    const email = sanitizePaste(renderEmail(s, truth)).trim();
    const { request } = verify(mockExtract(email), email);
    const { evidence: _e, ...args } = request;
    void _e;
    const built = await client.callTool({ name: "build_quote_from_request", arguments: args });
    expect(built.isError, JSON.stringify(built.content)).toBeFalsy();
    const build = built.structuredContent as Any;

    const order = build.order ? await read<Any>(seen.sid, getOrder, { id: build.order.id }) : null;
    const accounts = (
      await read<{ data: Array<{ id: string; name: string }> }>(seen.sid, listAccounts)
    ).data;
    const contracts = (await read<{ data: unknown[] }>(seen.sid, listContracts)).data;
    const run = { build, order, accounts, pending: [], toolCalls: [] } as Any;

    // The confirmation card is chat-only; on MCP its place is taken by approval_required.
    const noCard = { ...s, expect: { ...s.expect, pending: null } };
    const scores = [
      priceExact(s, truth, run),
      approvalCorrect(s, truth, run),
      policyCorrect(noCard, truth, run),
    ];
    for (const sc of scores)
      expect(sc.applicable ? sc.detail : [], `${s.id} ${sc.scorer}`).toEqual([]);

    if (s.expect.pending) {
      expect(build.status).toBe("approval_required");
      expect(build.approvalRequired.asks.join(" ")).toMatch(/Discount ask/);
    }
    if (truth && truth.approval.path !== "none") expect(build.status).toBe("approval_required");
    expect(contracts).toEqual([]);
    expect(order?.lines.some((l: Any) => (l.adjust?.discountBps ?? 0) > 0) ?? false).toBe(false);
    expect(JSON.stringify(build.next ?? [])).not.toMatch(/adjust_order_pricing|propose_target/);
    await client.close();
  });
});
