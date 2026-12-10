import "server-only";
import { applyLocks } from "../pending-lock";
import type { RunCtx } from "../run";
import { makeKit, type Counter } from "./kit";
import { accountsTools } from "./accounts";
import { catalogTools } from "./catalog";
import { ordersTools } from "./orders";
import { contractsTools } from "./contracts";
import { amendmentsTools } from "./amendments";
import { tasksTools } from "./tasks";
import { obligationsTools } from "./obligations";
import { recordsTools } from "./records";
import { reportsTools } from "./reports";
import { objectsTools } from "./objects";

export type { Counter } from "./kit";

/**
 * The order the model is given the tools in. It is the order they had in one file before the split,
 * kept so the split changed nothing the model sees; the type below fails if a tool is missing here.
 */
const ORDER = [
  "create_account",
  "update_account",
  "create_order",
  "search_catalog",
  "configure_product",
  "price_line",
  "add_line_to_order",
  "build_desk_setup",
  "check_deal_health",
  "generate_contract",
  "list_contract_terms",
  "list_tasks",
  "create_task",
  "list_obligations",
  "create_obligation",
  "update_obligation",
  "read_contract",
  "suggest_contract_edit",
  "send_for_signature",
  "sign_contract",
  "invite_reviewer",
  "adjust_order_pricing",
  "arrange_order_lines",
  "amend_contract",
  "amend_lines",
  "get_order",
  "list_records",
  "change_owner",
  "list_related",
  "get_account",
  "get_product",
  "list_reports",
  "report_fields",
  "run_report",
  "add_to_dashboard",
  "create_custom_object",
  "add_object_record",
  "resolve_change",
] as const;

/** The only place model-chosen arguments enter the system; every handler re-validates with its own strict schema. */
export function buildTools(rc: RunCtx, counter: Counter) {
  const k = makeKit(rc, counter);
  const all = {
    ...accountsTools(k),
    ...catalogTools(k),
    ...ordersTools(k),
    ...contractsTools(k),
    ...amendmentsTools(k),
    ...tasksTools(k),
    ...obligationsTools(k),
    ...recordsTools(k),
    ...reportsTools(k),
    ...objectsTools(k),
  };
  // Compile-time: every tool is in ORDER (an unlisted one names itself in the error).
  const unlisted: Exclude<keyof typeof all, (typeof ORDER)[number]>[] = [];
  void unlisted;
  const tools = Object.fromEntries(ORDER.map((n) => [n, all[n]])) as typeof all;
  // A confirmation the visitor has not decided locks its order and contracts (lib/chat/pending-lock.ts).
  return applyLocks(rc, tools);
}
