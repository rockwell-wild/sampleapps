import type { UIMessage } from "ai";
import type { ApiLogEvent } from "@/lib/api/types";
import type { RunMeta } from "./trace";

/**
 * Messages carry transient `data-apilog` parts so tool calls reach the API panel. An assistant message's
 * metadata names its run trace and summarizes it for the cost line.
 */
export type ChatUIMessage = UIMessage<
  RunMeta | undefined,
  {
    apilog: ApiLogEvent;
    limit: { kind: "turn" | "tools" };
    /** A guardrail changed what the visitor sees, for example an amount no tool returned. */
    guardrail: { kind: "amount_not_verified"; count: number };
  }
>;

/** A record shown inline in the chat after a tool changes (or finds) something. */
export interface ChatCard {
  kind:
    | "account"
    | "order"
    | "contract"
    | "asset"
    | "amendment"
    | "quote"
    | "catalog"
    | "report"
    | "dashboard"
    | "object";
  id?: string;
  title: string;
  subtitle?: string;
  status?: string;
  /** Short key facts, already formatted. Fictional data only. */
  facts?: string[];
  href?: string;
  /** Mini redline preview for contract edits. */
  redline?: { before: string; after: string; changeId: string };
}

export type PendingKind =
  "sign" | "amend_terms" | "amend_lines" | "invite_reviewer" | "adjust_pricing";

/** A sign or amend action waiting for the user's explicit confirmation. The model cannot confirm it. */
export interface PendingCard {
  actionId: string;
  kind: PendingKind;
  summary: string;
  facts: string[];
  expiresAt: string;
}

export interface ToolOutput {
  ok: boolean;
  status: number;
  data?: unknown;
  error?: { code: string; message: string; details?: unknown };
  card?: ChatCard;
  pending?: PendingCard;
}

export type ActionStatus = "pending" | "confirmed" | "cancelled" | "expired" | "failed";

export interface ActionView {
  id: string;
  kind: PendingKind;
  status: ActionStatus;
  summary: string;
  facts: string[];
  expiresAt: string;
  card?: ChatCard;
  error?: { code: string; message: string };
}

/** What the chat endpoints tell the UI about availability, so it can explain instead of failing. */
export interface ChatStatus {
  enabled: boolean;
  configured: boolean;
  budget: "ok" | "low" | "exhausted";
  messagesLeft: number;
  limits: { maxMessageChars: number; messagesPerSession: number };
}
