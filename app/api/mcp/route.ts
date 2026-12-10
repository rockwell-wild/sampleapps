import { otherMethods } from "@/lib/api/routes";
import { handleMcpPost } from "@/lib/mcp/handler";

/**
 * The MCP server (Streamable HTTP). POST carries every JSON-RPC message; there is no server-to-client
 * stream to GET and no server-side session to DELETE (sessions are signed ids, see lib/mcp/handler.ts),
 * so both get the API's JSON 405, which the transport allows.
 */
export const maxDuration = 60;

export const { GET, HEAD, PUT, PATCH, DELETE, OPTIONS } = otherMethods(["POST"]);

export function POST(req: Request): Promise<Response> {
  return handleMcpPost(req);
}
