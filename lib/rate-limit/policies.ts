/**
 * Central rate-limit policies. Defaults match the agreed plan; override per-deploy via env
 * only where noted. Windows are sliding.
 */
export interface Policy {
  limit: number;
  windowSeconds: number;
}

export const POLICIES = {
  /** Any /api/* request, per client IP. */
  apiIp: { limit: 120, windowSeconds: 60 },
  /** Any /api/* request, per session. */
  apiSession: { limit: 60, windowSeconds: 60 },
  /** Mutating requests (POST/PATCH/PUT/DELETE), per session. */
  apiWriteSession: { limit: 30, windowSeconds: 60 },
  /** Minting new anonymous sessions, per IP. */
  sessionCreateIp: { limit: 10, windowSeconds: 3600 },
  /**
   * Loading the example data into a new session (about 600 KB and 200 Redis commands), per IP. Counted
   * when it happens, on the session's first API call, so a session minted by a page view is counted too.
   * Over the limit the session starts empty and its pages offer to load the examples.
   */
  sessionSeedIp: { limit: 20, windowSeconds: 3600 },
  /** Joining a workspace with a code, per IP: the code space is large, but guessing is still capped. */
  workspaceJoin: { limit: 10, windowSeconds: 600 },
  /** The shared-workspace poll, per device. Kept apart from apiSession so polling cannot starve real work. */
  workspacePoll: { limit: 40, windowSeconds: 60 },
  /** Content-Security-Policy violation reports, per IP. A batch of reports is one request. */
  cspReportIp: { limit: 30, windowSeconds: 60 },
  /** Chatbot, per IP. */
  chatIpHour: { limit: 10, windowSeconds: 3600 },
  chatIpDay: { limit: 40, windowSeconds: 86400 },
  /** Chatbot, per session, per 24h. */
  chatSessionDay: { limit: 30, windowSeconds: 86400 },
  /** "Quote from email or RFP" paste mode, per session, per 24h. Each one is a larger model call. */
  dealdeskPasteSession: { limit: 5, windowSeconds: 86400 },
  /**
   * The MCP server (/api/mcp), per IP, on top of apiIp. It makes no model calls, so these bound load,
   * not cost: a connected agent lists tools and calls a few per question, well under either.
   */
  mcpIp: { limit: 60, windowSeconds: 60 },
  mcpIpDay: { limit: 1000, windowSeconds: 86400 },
} as const satisfies Record<string, Policy>;

export type PolicyName = keyof typeof POLICIES;

export const BODY_LIMITS = {
  default: 64 * 1024,
  document: 256 * 1024,
  chat: 8 * 1024,
  /** Paste mode: 8,000 characters, which can be up to 4 bytes each in UTF-8, plus JSON overhead. */
  paste: 36 * 1024,
  cspReport: 32 * 1024,
  /** One JSON-RPC message to the MCP server: the largest is a deal request with ten lines. */
  mcp: 32 * 1024,
} as const;
