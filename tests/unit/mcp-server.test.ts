import { beforeEach, describe, expect, it, vi } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

/**
 * The MCP server through the official SDK client, in process: the client's fetch calls the route's POST
 * directly, so every request goes through the same limits, origin check, session check and handlers as
 * over the network. Each tool is listed and called; sessions, refusals and isolation are checked.
 */

const { POST, GET, DELETE } = await import("@/app/api/mcp/route");
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { MCP_TOOLS, SHARED_TOOLS } = await import("@/lib/dealdesk/tool-core");
const { signSessionId, signMcpSessionId, newSessionId, readMcpSessionId } =
  await import("@/lib/session/sign");
const { buildTools } = await import("@/lib/chat/tools");
const { LOCKED_TOOLS } = await import("@/lib/chat/pending-lock");

const URL_ = "http://localhost:3000/api/mcp";
const SECRET = "s".repeat(40);

let ipN = 0;
/** A client on its own IP, so per-IP limits from other tests never apply. */
async function connect(opts: { ip?: string } = {}) {
  const ip = opts.ip ?? `198.51.100.${(ipN++ % 250) + 1}`;
  const seen: { sessionId: string | null } = { sessionId: null };
  const fetchFn = async (url: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("x-real-ip", ip);
    const req = new Request(url, { ...init, headers });
    const res = await (req.method === "POST" ? POST : req.method === "GET" ? GET! : DELETE!)(req);
    const sid = res.headers.get("mcp-session-id");
    if (sid) seen.sessionId = sid;
    return res;
  };
  const client = new Client({ name: "test-agent", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(URL_), { fetch: fetchFn }));
  return { client, seen, ip };
}

type Result = Awaited<ReturnType<Client["callTool"]>>;
const data = (r: Result) => r.structuredContent as Record<string, any>;

beforeEach(() => __resetMemoryLimiter());

describe("tools/list", () => {
  it("lists the nine deal desk tools with strict schemas and honest hints", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      "search_catalog",
      "get_product",
      "configure_product",
      "price_line",
      "find_or_create_account",
      "build_quote_from_request",
      "get_order",
      "explain_line_price",
      "check_deal_health",
    ]);
    for (const t of tools) {
      expect(t.inputSchema.additionalProperties, t.name).toBe(false);
      expect(t.description, t.name).toBeTruthy();
      expect(t.description, t.name).not.toMatch(/[\u2013\u2014]/);
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
    }
    const writes = tools.filter((t) => !t.annotations?.readOnlyHint).map((t) => t.name);
    expect(writes.sort()).toEqual(["build_quote_from_request", "find_or_create_account"]);
    await client.close();
  });
});

describe("one definition for chat and MCP", () => {
  it("every shared tool has the same schema object on both surfaces", () => {
    const chat = buildTools(
      { sid: "s", ip: "192.0.2.1", store: {} as never, emit: () => undefined },
      { n: 0 },
    ) as unknown as Record<string, { inputSchema: unknown; description: string }>;
    for (const [name, t] of Object.entries(SHARED_TOOLS)) {
      expect(MCP_TOOLS[name as keyof typeof MCP_TOOLS], name).toBe(t);
      expect(chat[name]?.inputSchema, name).toBe(t.input);
      expect(chat[name]?.description, name).toBe(t.description("chat"));
    }
  });

  it("no MCP tool is one that changes an order or contract", () => {
    for (const name of Object.keys(MCP_TOOLS)) expect(LOCKED_TOOLS, name).not.toHaveProperty(name);
    for (const t of Object.values(MCP_TOOLS))
      expect(t.description("mcp")).not.toMatch(/adjust_order_pricing|propose_target_discount/);
  });
});

describe("tools/call", () => {
  it("calls each tool through the SDK client", async () => {
    const { client } = await connect();
    const call = (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args });

    const search = await call("search_catalog", { query: "analytics" });
    expect(search.isError).toBeFalsy();
    const products = data(search).result as Array<{ id: string; name: string }>;
    expect(products.some((p) => p.id === "pinecrest-analytics")).toBe(true);

    const product = await call("get_product", { productId: "pinecrest-analytics" });
    expect(data(product)).toMatchObject({
      id: "pinecrest-analytics",
      configurable: expect.any(Boolean),
    });

    const configured = await call("configure_product", {
      productId: "pinecrest-analytics",
      qty: 25,
      selection: {},
    });
    expect(configured.isError).toBeFalsy();
    expect(data(configured)).toHaveProperty("valid");

    const priced = await call("price_line", {
      productId: "pinecrest-analytics",
      qty: 25,
      termMonths: 12,
    });
    expect(priced.isError, JSON.stringify(priced.content)).toBeFalsy();
    expect(JSON.stringify(data(priced))).toMatch(/\$/);

    const made = await call("find_or_create_account", {
      name: "Quillfeather Analytics GmbH",
      currency: "EUR",
      customerType: "new",
    });
    expect(data(made)).toMatchObject({ how: "created", currency: "EUR" });
    const again = await call("find_or_create_account", { name: "quillfeather analytics" });
    expect(data(again)).toMatchObject({ how: "matched", id: data(made).id });

    const built = await call("build_quote_from_request", {
      account: { name: "Quillfeather Analytics" },
      lines: [{ productHint: "Pinecrest Analytics", qty: 25, termMonths: 12, optionHints: [] }],
      discountAsk: { kind: "percent", percent: 10 },
    });
    expect(built.isError, JSON.stringify(built.content)).toBeFalsy();
    const b = data(built);
    expect(b.account).toMatchObject({ how: "matched", id: data(made).id });
    expect(b.order.lines).toHaveLength(1);
    expect(b.order.currency).toBe("EUR");
    // A discount ask is explained, never applied, and the chat-only next steps are gone.
    expect(b.status).toBe("approval_required");
    expect(b.approvalRequired.explanation).toMatch(/never applies a discount/);
    expect(JSON.stringify(b.next)).not.toMatch(/adjust_order_pricing|propose_target_discount/);
    expect(b.request[0]).toMatch(/connected agent/);

    const order = await call("get_order", { order: b.order.number });
    expect(data(order)).toMatchObject({ number: b.order.number });

    const explained = await call("explain_line_price", { orderId: b.order.id });
    expect(data(explained).lines[0].steps.length).toBeGreaterThan(0);

    const none = await call("check_deal_health", { orderId: b.order.id, discountPercent: 0 });
    expect(data(none)).toMatchObject({ status: "ok", note: "Nothing was changed." });
    const health = await call("check_deal_health", { orderId: b.order.id, discountPercent: 15 });
    expect(data(health)).toMatchObject({ status: "approval_required" });
    expect(data(health).approvalRequired.asks[0]).toMatch(/15% discount/);

    // Still no discount on the order.
    const after = await call("get_order", { order: b.order.id });
    expect(JSON.stringify(data(after))).not.toMatch(/Negotiated discount/);
    await client.close();
  });

  it("refuses unknown keys, a price field and an unknown tool", async () => {
    const { client } = await connect();
    const extra = await client.callTool({
      name: "price_line",
      arguments: { productId: "pinecrest-analytics", qty: 1, termMonths: 12, unitPrice: 1 },
    });
    expect(extra.isError).toBe(true);
    const priced = await client.callTool({
      name: "build_quote_from_request",
      arguments: {
        account: { name: "Brightmoor Labs" },
        lines: [{ productHint: "Pinecrest Analytics", qty: 5, optionHints: [], price: 100 }],
        discountAsk: { kind: "none" },
      },
    });
    expect(priced.isError).toBe(true);
    await expect(client.callTool({ name: "sign_contract", arguments: {} })).rejects.toThrow(
      /not found/,
    );
    await client.close();
  });
});

describe("sessions", () => {
  it("issues a signed session id that is not a session cookie", async () => {
    const { client, seen } = await connect();
    expect(seen.sessionId).toMatch(/^[A-Za-z0-9_-]{22}\.\d+\.[A-Za-z0-9_-]+$/);
    expect(await readMcpSessionId(seen.sessionId, SECRET)).toBe(seen.sessionId!.split(".")[0]);
    await client.close();
  });

  it("keeps each session's workspace apart", async () => {
    const a = await connect();
    const b = await connect();
    const made = await a.client.callTool({
      name: "find_or_create_account",
      arguments: { name: "Lanternfield Robotics" },
    });
    expect(data(made).how).toBe("created");
    const other = await b.client.callTool({
      name: "find_or_create_account",
      arguments: { name: "Lanternfield Robotics" },
    });
    expect(data(other).how).toBe("created");
    expect(data(other).id).not.toBe(data(made).id);
    await a.client.close();
    await b.client.close();
  });

  const list = (headers: Record<string, string>) =>
    POST(
      new Request(URL_, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
          "x-real-ip": "198.51.100.251",
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );

  it("requires the session id after initialize, and refuses a forged or cookie one", async () => {
    expect((await list({})).status).toBe(400);
    const id = newSessionId();
    const cookie = await signSessionId(id, SECRET);
    expect((await list({ "mcp-session-id": cookie })).status).toBe(404);
    const otherSecret = await signMcpSessionId(id, "t".repeat(40));
    expect((await list({ "mcp-session-id": otherSecret })).status).toBe(404);
    const old = await signMcpSessionId(id, SECRET, Date.now() - 25 * 3600 * 1000);
    expect((await list({ "mcp-session-id": old })).status).toBe(404);
    const good = await signMcpSessionId(id, SECRET);
    const ok = await list({ "mcp-session-id": good });
    expect(ok.status).toBe(200);
  });

  it("refuses a browser on another site, a batch, and GET", async () => {
    const id = await signMcpSessionId(newSessionId(), SECRET);
    const cross = await list({ "mcp-session-id": id, origin: "https://elsewhere.example" });
    expect(cross.status).toBe(403);
    const batch = await POST(
      new Request(URL_, {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "198.51.100.252" },
        body: JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "tools/list" }]),
      }),
    );
    expect(batch.status).toBe(400);
    const get = await GET!(new Request(URL_));
    expect(get.status).toBe(405);
  });

  it("limits each IP separately from the rest of the API", async () => {
    const id = await signMcpSessionId(newSessionId(), SECRET);
    let last = 0;
    for (let i = 0; i < 61; i++)
      last = (await list({ "mcp-session-id": id, "x-real-ip": "198.51.100.253" })).status;
    expect(last).toBe(429);
  });

  it("falls back from the 2026 envelope to initialize for a negotiating client", async () => {
    const client = new Client(
      { name: "negotiating", version: "1" },
      { versionNegotiation: { mode: "auto" } },
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(URL_), {
        fetch: async (url, init) => {
          const headers = new Headers(init?.headers);
          headers.set("x-real-ip", "198.51.100.254");
          return POST(new Request(url, { ...init, headers }));
        },
      }),
    );
    expect((await client.listTools()).tools).toHaveLength(9);
    await client.close();
  });
});
