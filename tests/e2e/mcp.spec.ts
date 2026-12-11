import { expect, test } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import AxeBuilder from "./axe";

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

test("a person applies the discount an agent could only request, from the review link", async ({
  baseURL,
  page,
}) => {
  const ip = `10.253.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`;
  const client = new Client({ name: "e2e-agent", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/api/mcp", baseURL), {
      fetch: async (url, init) => {
        const headers = new Headers(init?.headers);
        headers.set("x-real-ip", ip);
        return fetch(url, { ...init, headers });
      },
    }),
  );
  const built = await client.callTool({
    name: "build_quote_from_request",
    arguments: {
      account: { name: "Wrenhollow Instruments", customerType: "new" },
      lines: [{ productHint: "Pinecrest Analytics", qty: 40, termMonths: 12, optionHints: [] }],
      discountAsk: { kind: "percent", percent: 25 },
    },
  });
  const b = built.structuredContent as {
    status: string;
    order: { id: string; number: string };
    review: { url: string };
  };
  expect(b.status).toBe("approval_required");
  const url = new URL(b.review.url);
  expect(url.origin).toBe(new URL(baseURL!).origin);

  const res = await page.goto(url.pathname);
  expect(res?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(
    page.getByRole("heading", { name: /Review a deal from a connected agent/ }),
  ).toBeVisible();
  await expect(page.getByTestId("handoff-asks")).toContainText("Discount ask: 25% off");
  await expect(page.getByTestId("handoff-preview")).toContainText("Discount needs approval first");
  const a11y = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(a11y.violations.map((v) => v.id)).toEqual([]);

  await page.getByTestId("handoff-percent").fill("10");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByTestId("handoff-preview")).toContainText("With 10% on every line");
  await page.getByTestId("handoff-percent").fill("25");
  await page.getByTestId("handoff-apply").click();
  await expect(page.getByTestId("handoff-applied")).toContainText("A 25% discount was applied");
  await expect(page.getByTestId("handoff-current")).toContainText("Discount needs approval first");

  // The agent sees it on its own order.
  const order = await client.callTool({ name: "get_order", arguments: { order: b.order.id } });
  expect(JSON.stringify(order.structuredContent)).toMatch(/Negotiated discount/);
  await client.close();

  await page.getByTestId("handoff-open").click();
  await page.waitForURL(`**/quote-to-cash/orders/${b.order.id}`);
  await expect(page.getByText(b.order.number).first()).toBeVisible();
});

test("an unknown review link says so", async ({ page }) => {
  await page.goto("/quote-to-cash/review/AAAAAAAAAAAAAAAAAAAAAA");
  await expect(page.getByTestId("handoff-missing")).toContainText("not valid or has expired");
});
