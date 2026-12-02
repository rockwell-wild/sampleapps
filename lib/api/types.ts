/** Shared (client + server) API contract types. No server-only imports here. */

export const HEADER_REQUEST_ID = "x-request-id";
export const HEADER_SOURCE = "x-api-source";

export type ApiSource = "ui" | "chatbot";

export interface ApiErrorBody {
  error: { code: string; message: string; requestId: string; details?: unknown };
}

/** One entry in the developer API panel. Bodies are already redacted/truncated. */
export interface ApiLogEvent {
  id: string; // request id
  at: number; // epoch ms (request start)
  method: string;
  path: string; // path + query
  status: number;
  /** Total time as seen by the caller. */
  latencyMs: number;
  /** Time spent in the server handler (from the Server-Timing response header), when known. */
  serverMs?: number;
  source: ApiSource;
  request: unknown;
  response: unknown;
}
