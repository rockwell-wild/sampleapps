import { expect, test } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

/**
 * The MCP endpoint on the built app, through the official SDK client over real HTTP: the route, the
 * proxy (which must set no cookie here) and the session header all as a connected agent sees them.
 */

test("an MCP client builds a quote without the chatbot", async ({ baseURL }) => {
  const ip = `10.251.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const cookies: string[] = [];
  const client = new Client({ name: "e2e-agent", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/api/mcp", baseURL), {
      fetch: async (url, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-real-ip", ip);
        const res = await fetch(url, { ...init, headers });
        const set = res.headers.get("set-cookie");
        if (set) cookies.push(set);
        return res;
      },
    }),
  );

  const { tools } = await client.listTools();
  expect(tools).toHaveLength(9);

  const built = await client.callTool({
    name: "build_quote_from_request",
    arguments: {
      account: { name: "Harrowgate Instruments", customerType: "new" },
      lines: [{ productHint: "Pinecrest Analytics", qty: 120, termMonths: 12, optionHints: [] }],
      discountAsk: { kind: "percent", percent: 12 },
    },
  });
  expect(built.isError).toBeFalsy();
  const b = built.structuredContent as {
    status: string;
    order: { id: string; number: string; lines: unknown[] };
  };
  expect(b.order.lines).toHaveLength(1);
  expect(b.status).toBe("approval_required");

  const order = await client.callTool({ name: "get_order", arguments: { order: b.order.number } });
  expect(order.isError).toBeFalsy();
  expect(cookies).toEqual([]);
  await client.close();
});

test("GET and a forged session are refused", async ({ request }) => {
  expect((await request.get("/api/mcp")).status()).toBe(405);
  const r = await request.post("/api/mcp", {
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-session-id": "AAAAAAAAAAAAAAAAAAAAAA.1.forged",
      "x-real-ip": "10.252.0.1",
    },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  });
  expect(r.status()).toBe(404);
  expect(r.headers()["set-cookie"]).toBeUndefined();
});
