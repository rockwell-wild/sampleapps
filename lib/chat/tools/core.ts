import "server-only";
import { tool } from "ai";
import type { z } from "zod";
import type { CoreTool } from "@/lib/dealdesk/tool-core";
import type { Kit } from "./kit";

/**
 * A tool defined once in `lib/dealdesk/tool-core.ts`, as the chat assistant gets it: the same schema and
 * code the MCP server registers, with the chat description, behind the per-turn cap and safety net.
 */
export function chatTool<S extends z.ZodType>(k: Kit, t: CoreTool<S>) {
  return tool({
    description: t.description("chat"),
    inputSchema: t.input as z.ZodType<z.output<S>>,
    execute: k.guarded((i: z.output<S>) => t.run(k, i, "chat")),
  });
}
