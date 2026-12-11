import "server-only";
import { isLegacyRequest, legacyStatelessFallback } from "@modelcontextprotocol/server";
import { clientIp, readBodyLimited } from "@/lib/api/endpoint";
import { ApiError } from "@/lib/api/errors";
import { assertJsonContentType, assertSameOrigin } from "@/lib/api/request-guard";
import { requestIdFrom } from "@/lib/api/request-id";
import type { RunCtx } from "@/lib/chat/run";
import { hctx } from "@/lib/chat/run";
import { MCP_TOOLS } from "@/lib/dealdesk/tool-core";
import { sessionSecret } from "@/lib/env";
import { consume, type LimitResult } from "@/lib/rate-limit";
import { BODY_LIMITS, type PolicyName } from "@/lib/rate-limit/policies";
import { ensureBootstrapped } from "@/lib/seed/bootstrap";
import { newSessionId, readMcpSessionId, signMcpSessionId } from "@/lib/session/sign";
import { siteUrl } from "@/lib/site";
import { getStore, NotConfiguredError } from "@/lib/store";
import { createMcpServer } from "./server";

/**
 * The MCP endpoint, Streamable HTTP, protocol revision 2025-11-25 (and the 2025 revisions before it).
 *
 * Sessions: the `initialize` response carries an `Mcp-Session-Id` signed with SESSION_SECRET, and the
 * client sends it back on every later request. The id names the session's own anonymous workspace,
 * seeded with example data on its first tool call, like a new browser session. Nothing is held in memory
 * between requests: each request is verified, served by a fresh server instance over the SDK's stateless
 * transport, and forgotten, so it runs the same on one process or many.
 *
 * A request in the 2026-07-28 envelope (no sessions) is answered as a 2025 server answers it, method not
 * found, and a negotiating client falls back to `initialize`.
 *
 * Limits, in order: the API's per-IP limit, the MCP per-IP limits, origin (a browser on another site is
 * refused, which also stops DNS rebinding), body size, one message per request (no batches, so one tool
 * call per request), session creation per IP, the per-session API limit and, for a tool that writes, the
 * per-session write limit. The handlers then enforce the workspace record caps. No model is called.
 */

const HEADERS = { "cache-control": "no-store" } as const;
export const MCP_SESSION_HEADER = "mcp-session-id";

type JsonRpcId = string | number | null;

class McpRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: number,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

const rpcError = (
  requestId: string,
  status: number,
  code: number,
  message: string,
  id: JsonRpcId = null,
  headers: Record<string, string> = {},
) =>
  Response.json(
    { jsonrpc: "2.0", id, error: { code, message } },
    { status, headers: { ...HEADERS, "x-request-id": requestId, ...headers } },
  );

async function limit(policy: PolicyName, key: string): Promise<LimitResult> {
  const r = await consume(policy, key);
  if (!r.ok)
    throw new McpRefusal(429, -32000, "Too many requests. Please slow down.", {
      "retry-after": String(Math.max(1, Math.ceil((r.resetAt - Date.now()) / 1000))),
    });
  return r;
}

interface RpcMessage {
  jsonrpc?: unknown;
  id?: JsonRpcId;
  method?: unknown;
  params?: { name?: unknown };
}

/**
 * The origin the agent connected to, for links in results (a hand-off review page). The Host header the
 * client sent, as the platform forwards it; a malformed one falls back to the site's configured URL. A
 * client that lies about it only gets a broken link for itself.
 */
export function requestOrigin(req: Request): string {
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "")
    .split(",")[0]!
    .trim();
  const proto = (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", ""))
    .split(",")[0]!
    .trim();
  if (!/^[a-z0-9.-]{1,253}(:\d{1,5})?$/i.test(host) || !/^https?$/.test(proto))
    return siteUrl().origin;
  return `${proto}://${host}`;
}

export async function handleMcpPost(req: Request): Promise<Response> {
  const requestId = requestIdFrom(req.headers);
  let id: JsonRpcId = null;
  try {
    const ip = clientIp(req);
    await limit("apiIp", ip);
    await limit("mcpIp", ip);
    await limit("mcpIpDay", ip);
    try {
      assertSameOrigin(req);
    } catch (e) {
      if (e instanceof ApiError) throw new McpRefusal(403, -32000, e.message);
      throw e;
    }
    const secret = sessionSecret();
    if (!secret) throw new NotConfiguredError("SESSION_SECRET");

    let body: unknown;
    try {
      const text = await readBodyLimited(req, BODY_LIMITS.mcp);
      if (text === null) throw new McpRefusal(400, -32600, "Send one JSON-RPC message.");
      assertJsonContentType(req);
      body = JSON.parse(text);
    } catch (e) {
      if (e instanceof McpRefusal) throw e;
      if (e instanceof ApiError) throw new McpRefusal(e.status, -32600, e.message);
      throw new McpRefusal(400, -32700, "Parse error: the body is not valid JSON.");
    }
    if (Array.isArray(body) || !body || typeof body !== "object")
      throw new McpRefusal(
        400,
        -32600,
        "Send one JSON-RPC message per request; batches are not accepted.",
      );
    const msg = body as RpcMessage;
    if (typeof msg.id === "string" || typeof msg.id === "number") id = msg.id;

    // The 2026-07-28 envelope: unknown to a 2025 server, so the client falls back to `initialize`.
    if (!(await isLegacyRequest(req, body))) {
      if (msg.id === undefined) return new Response(null, { status: 202, headers: HEADERS });
      return rpcError(requestId, 200, -32601, "Method not found", id);
    }

    let sid: string;
    let issued: string | null = null;
    if (msg.method === "initialize") {
      await limit("sessionCreateIp", ip);
      sid = newSessionId();
      issued = await signMcpSessionId(sid, secret);
    } else {
      const header = req.headers.get(MCP_SESSION_HEADER);
      if (!header)
        throw new McpRefusal(400, -32000, "Missing Mcp-Session-Id. Send initialize first.");
      const known = await readMcpSessionId(header, secret);
      // 404 tells the client the session is gone, so it starts a new one.
      if (!known)
        throw new McpRefusal(404, -32001, "Session not found or expired. Initialize again.");
      sid = known;
    }
    await limit("apiSession", sid);

    const rc: RunCtx = {
      sid,
      ip,
      store: getStore(),
      origin: requestOrigin(req),
      emit: () => undefined,
    };
    if (msg.method === "tools/call") {
      const name = typeof msg.params?.name === "string" ? msg.params.name : "";
      const tool = (MCP_TOOLS as Record<string, { readOnly: boolean }>)[name];
      if (tool && !tool.readOnly) await limit("apiWriteSession", sid);
      // A new workspace gets the example data on its first tool call, as a new browser session does.
      await ensureBootstrapped({ ...hctx(rc), requestId, source: "chatbot" });
    }

    const serve = legacyStatelessFallback(
      () => createMcpServer(rc),
      (e) =>
        console.error("[mcp] request failed", {
          requestId,
          error: e instanceof Error ? e.name : "unknown",
        }),
      { maxRequestBodySize: BODY_LIMITS.mcp },
    );
    const res = await serve(req, { parsedBody: body });
    const headers = new Headers(res.headers);
    headers.set("cache-control", "no-store");
    headers.set("x-request-id", requestId);
    if (issued) headers.set(MCP_SESSION_HEADER, issued);
    return new Response(res.body, { status: res.status, headers });
  } catch (e) {
    if (e instanceof McpRefusal)
      return rpcError(requestId, e.status, e.code, e.message, id, e.headers);
    if (e instanceof NotConfiguredError)
      return rpcError(requestId, 503, -32603, "Service temporarily unavailable", id);
    // Never the body or the arguments: the error class and the request id only.
    console.error("[mcp] failed", { requestId, error: e instanceof Error ? e.name : "unknown" });
    return rpcError(requestId, 500, -32603, "Internal error", id);
  }
}
