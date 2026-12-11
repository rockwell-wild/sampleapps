/**
 * Sends the model only the tools that fit the conversation. Every step of a turn re-sends the tool
 * schemas, so the full set (about 3,000 tokens) is what makes a multi-step turn exceed Groq's free
 * per-minute token cap. Selection is by keywords in the last visitor messages plus the tools used
 * recently; with no signal, every tool is offered so nothing is ever unreachable.
 */

const GROUPS: Record<string, { words: RegExp; tools: string[] }> = {
  account: {
    words: /\b(accounts?|customers?|address|industry|currency|billing|payment|company|rename)\b/i,
    tools: ["create_account", "get_account", "update_account"],
  },
  catalog: {
    words:
      /\b(catalog|products?|pric\w*|quote|seats?|licen[cs]es?|discounts?|configure|tiers?|ai|llms?|tokens?|models?|copilots?|inference|capacity|fine-?tun\w*|evals?)\b/i,
    tools: ["search_catalog", "get_product", "configure_product", "price_line"],
  },
  order: {
    words:
      /\b(orders?|lines?|quantit\w*|add|seats?|terms?|months?|years?|discount\w*|negotiat\w*|group\w*|ungroup\w*|reorder\w*|rearrange\w*)\b/i,
    tools: [
      "get_order",
      "create_order",
      "add_line_to_order",
      "price_line",
      "search_catalog",
      "adjust_order_pricing",
      "arrange_order_lines",
    ],
  },
  contract: {
    words:
      /\b(contracts?|clauses?|terms?|redlines?|edit|changes?|review\w*|invite|approve\w*|sign\w*|signature|msa|generate|renewal|liability|confidential\w*)\b/i,
    tools: [
      "generate_contract",
      "list_contract_terms",
      "read_contract",
      "suggest_contract_edit",
      "resolve_change",
      "send_for_signature",
      "sign_contract",
      "invite_reviewer",
    ],
  },
  desk: {
    words: /\b(desks?|standing|chairs?|mats?|workspace|bundle|studio|executive|backboard)\b/i,
    tools: ["build_desk_setup", "create_order", "get_order", "search_catalog"],
  },
  health: {
    words: /\b(margins?|approval|policy|what[- ]?if|deal health|how much (?:can|could))\b/i,
    tools: ["check_deal_health", "adjust_order_pricing", "get_order"],
  },
  /** Questions about an existing price: the order and its stored trace, never a fresh quote. */
  explain: {
    words:
      /\b(why|explain\w*|price[- ]trace|trace|priced at|how (?:was|is|did)\b[^.?!]{0,40}\b(?:priced|calculated|computed)|breakdown|where does)\b/i,
    tools: ["get_order", "get_product", "explain_line_price"],
  },
  /** Paste mode: a reviewed deal request is built into a quote. */
  dealdesk: {
    words:
      /\b(deal requests?|dr_[a-z0-9]{8}|quote from (?:an? |the )?(?:email|rfp)|rfp|target (?:total|price)|build (?:a |the )?quote)\b/i,
    tools: [
      "build_quote_from_request",
      "propose_target_discount",
      "check_deal_health",
      "adjust_order_pricing",
      "explain_line_price",
      "get_order",
    ],
  },
  tasks: {
    words: /\b(tasks?|to-?do|remind\w*|due|follow-?ups?|deadlines?)\b/i,
    tools: ["list_tasks", "create_task"],
  },
  obligations: {
    words:
      /\b(obligations?|commitments?|deliverables?|flows?|routing|escalat\w*|post-?signature)\b/i,
    tools: ["list_obligations", "create_obligation", "update_obligation"],
  },
  reports: {
    words:
      /\b(reports?|dashboards?|charts?|graphs?|matrix|pivot|kpis?|metrics?|pipeline|group(?:ed)? by|broken down|by (?:industry|account|month|quarter|stage|category|owner))\b/i,
    tools: ["list_reports", "report_fields", "run_report", "add_to_dashboard"],
  },
  objects: {
    words: /\b(objects?|object manager|picklist|fields?|custom records?)\b/i,
    tools: [
      "create_custom_object",
      "add_object_record",
      "list_reports",
      "report_fields",
      "run_report",
    ],
  },
  owner: {
    words: /\b(owner\w*|owns?|assign\w*|reassign\w*|transfer\w*|belongs?|hand\s?over)\b/i,
    tools: ["change_owner", "list_records", "list_related"],
  },
  amend: {
    words: /\b(amend\w*|upgrade|remove|co-?term|renew\w*|assets?|active|reduce|increase)\b/i,
    tools: ["amend_contract", "amend_lines", "list_related"],
  },
};

/** Offered only when a message or recent tool use points at them, never as the no-signal default. */
export const KEYWORD_ONLY = [
  "list_reports",
  "report_fields",
  "run_report",
  "add_to_dashboard",
  "create_custom_object",
  "add_object_record",
  "change_owner",
  "arrange_order_lines",
  "build_quote_from_request",
  "propose_target_discount",
  "explain_line_price",
];

/** The only tools a paste turn offers: build the reviewed request, explain a line it priced. */
export const PASTE_TOOLS = ["build_quote_from_request", "explain_line_price"];

/**
 * A paste turn: the visitor's new message names a reviewed deal request to build (what the paste panel
 * sends: "Build the quote from deal request dr_xxxxxxxx version N."). It gets `PASTE_TOOLS` and the short
 * prompt. The build makes any discount card itself, so nothing else is needed; anything else the visitor
 * asks waits for their next message, which is selected as usual.
 */
export const isPasteTurn = (message: string) =>
  /\bdr_[a-z0-9]{8}\b/.test(message) && /\b(build|quote)\b/i.test(message);

/** Always available and small. */
const CORE = ["list_records", "list_related"];

const toolGroup = (name: string) =>
  Object.entries(GROUPS)
    .filter(([, g]) => g.tools.includes(name))
    .map(([k]) => k);

/**
 * @param userTexts the last few visitor messages, newest last
 * @param recentTools names of tools called in the replayed history
 * @returns the tool names to offer, or undefined for all of them
 */
export function selectTools(userTexts: string[], recentTools: string[]): string[] | undefined {
  const keys = new Set<string>();
  for (const t of userTexts.slice(-2))
    for (const [k, g] of Object.entries(GROUPS)) if (g.words.test(t)) keys.add(k);
  for (const n of recentTools.slice(-4)) for (const k of toolGroup(n)) keys.add(k);
  if (keys.size === 0) return undefined;
  const out = new Set(CORE);
  for (const k of keys) for (const t of GROUPS[k]!.tools) out.add(t);
  return [...out];
}
