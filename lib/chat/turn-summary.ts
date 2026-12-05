import type { ToolOutput } from "./types";

/**
 * The closing message the server writes when the model wrote none. It is built only from what the
 * tools returned in this turn, so it is deterministic and cannot claim anything that did not happen:
 * what was done, what is waiting for the visitor's confirmation, what was refused and why, and whether
 * a per-message limit cut the turn short.
 */

/** One tool call in the turn, as the UI message stream reported it. */
export interface ToolEvent {
  name: string;
  output?: ToolOutput;
  /** Set when the tool threw instead of returning (the SDK's tool-output-error). */
  errorText?: string;
}

/** Shown when a turn ends without the assistant writing anything and no tool ran. */
export const EMPTY_ANSWER_TEXT = "I ran out of room before answering. Try a narrower question.";

/** Tools that only read. Their results are listed as "Looked up", never as "Done". */
const READS = new Set([
  "search_catalog",
  "configure_product",
  "price_line",
  "check_deal_health",
  "list_contract_terms",
  "list_tasks",
  "list_obligations",
  "read_contract",
  "get_order",
  "list_records",
  "list_related",
  "get_account",
  "get_product",
  "list_reports",
  "report_fields",
]);

/** What a refusal means for the visitor, by code. Other codes use the handler's own message. */
const REASONS: Record<string, string> = {
  pending_confirmation: "a confirmation is waiting for you first",
  forbidden: "your current profile (Run as) is not allowed to do this",
  tool_limit: "the per-message limit on tool calls was reached",
  tool_error: "it failed unexpectedly",
};

const label = (name: string) => {
  const s = name.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** Keeps a reason to one short sentence with no trailing full stop (the line adds its own). */
const short = (s: string) => {
  const one = s.replace(/\s+/g, " ").trim().replace(/\.$/, "");
  return one.length > 160 ? `${one.slice(0, 157)}...` : one;
};

const reasonOf = (e: ToolEvent) => {
  const code = e.output?.error?.code;
  if (code && REASONS[code]) return REASONS[code]!;
  if (e.output?.error?.message) return short(e.output.error.message);
  return e.errorText ? "it failed unexpectedly" : "it did not complete";
};

const what = (e: ToolEvent) => {
  const c = e.output?.card;
  return c ? `${label(e.name)}: ${c.title}${c.status ? ` (${c.status})` : ""}` : label(e.name);
};

export interface TurnEnd {
  /** True when the turn stopped on a per-message limit (step or token cap) rather than by answering. */
  limitHit: boolean;
}

export function summarizeTurn(events: ToolEvent[], end: TurnEnd): string {
  const done: string[] = [];
  const looked: string[] = [];
  const waiting: string[] = [];
  const refused: string[] = [];

  for (const e of events) {
    const o = e.output;
    if (o?.pending) waiting.push(o.pending.summary);
    else if (o?.ok) (READS.has(e.name) ? looked : done).push(what(e));
    else refused.push(`${label(e.name)}: not done, because ${reasonOf(e)}.`);
  }

  const limit = end.limitHit || events.some((e) => e.output?.error?.code === "tool_limit");
  const limitLine =
    "I reached the limit for one message before writing an answer. Ask me to continue.";

  if (!done.length && !waiting.length && !refused.length) {
    if (!events.length) return EMPTY_ANSWER_TEXT;
    return limit
      ? "I looked things up but reached the limit for one message before writing an answer. Ask me to continue."
      : "I looked things up but ran out of room before answering. Try a narrower question.";
  }

  const uniq = (xs: string[]) => [...new Set(xs)];
  const out = ["Here is where this message got to:"];
  for (const d of uniq(done)) out.push(`- Done: ${d}.`);
  for (const w of uniq(waiting))
    out.push(`- Waiting for your confirmation: ${w}. Use Confirm or Cancel on the card above.`);
  for (const r of uniq(refused)) out.push(`- ${r}`);
  if (looked.length) out.push(`- Looked up: ${uniq(looked).join("; ")}.`);
  if (waiting.length) out.push("", "Nothing that is waiting for you has happened yet.");
  if (limit) out.push("", limitLine);
  return out.join("\n");
}
