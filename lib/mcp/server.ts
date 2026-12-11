import "server-only";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { RunCtx } from "@/lib/chat/run";
import { makeKit } from "@/lib/chat/tools/kit";
import type { ToolOutput } from "@/lib/chat/types";
import { MCP_TOOLS, type CoreTool } from "@/lib/dealdesk/tool-core";

export const MCP_SERVER_INFO = { name: "quote-to-cash-deal-desk", version: "1.0.0" } as const;

export const MCP_INSTRUCTIONS =
  "A fictional quote-to-cash deal desk. Every product, account and price here is made up. " +
  "Your connection has its own workspace with example data, kept for 24 hours. " +
  "To quote a customer email: read it yourself, then call build_quote_from_request with what the customer asks for, " +
  "in their own words. Prices come only from this server's pricing engine: never send or state a price you worked out. " +
  "This server never applies a discount, signs, amends or deletes anything; such asks come back as approval_required. " +
  "A build that needs a person also returns review.url: give it to a person, who can apply the discount there.";

/** A tool result as MCP content: the same data the chat model gets, as JSON text and structured content. */
export function toCallToolResult(out: ToolOutput): CallToolResult {
  if (!out.ok) {
    const error = { code: out.error?.code ?? "error", message: out.error?.message ?? "Failed" };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify({ error }) }],
      structuredContent: { error },
    };
  }
  const data =
    out.data && typeof out.data === "object" && !Array.isArray(out.data)
      ? (out.data as Record<string, unknown>)
      : { result: out.data ?? null };
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

/**
 * One MCP server instance for one HTTP request, bound to that session's workspace. Every tool is the
 * tool-core definition the chat uses, run through the same kit (per-call cap, safety net, in-process
 * handlers). Nothing here calls a model.
 */
export function createMcpServer(rc: RunCtx): McpServer {
  const server = new McpServer(MCP_SERVER_INFO, { instructions: MCP_INSTRUCTIONS });
  const k = makeKit(rc, { n: 0 });
  for (const [name, t] of Object.entries(MCP_TOOLS) as Array<[string, CoreTool]>) {
    server.registerTool(
      name,
      {
        description: t.description("mcp"),
        // Every tool-core input is a strict object schema.
        inputSchema: t.input as z.ZodObject,
        annotations: {
          readOnlyHint: t.readOnly,
          destructiveHint: false,
          idempotentHint: t.readOnly,
          openWorldHint: false,
        },
      },
      async (input: Record<string, unknown>) =>
        toCallToolResult(await k.guarded((i: unknown) => t.run(k, i as never, "mcp"))(input)),
    );
  }
  return server;
}
