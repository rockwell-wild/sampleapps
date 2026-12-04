import "server-only";
import type { Account } from "@/lib/accounts/schema";
import type { HandlerCtx } from "@/lib/api/endpoint";
import type { Contract } from "@/lib/contracts/types";
import { addMonths } from "@/lib/dates";
import { getRecord, listRecords, newId, putRecord, todayIso } from "@/lib/data/records";
import type { Order } from "@/lib/orders/types";
import { validateValues, type ObjectDef, type ObjectRecord } from "@/lib/objects/types";
import { SESSION_TTL_SECONDS } from "@/lib/session/sign";
import type { ManualTask } from "@/lib/tasks/types";
import {
  MAX_DEPTH,
  MAX_FIRINGS_PER_EVENT,
  STARTER_FLOWS,
  addDaysIso,
  allMatch,
  describeAction,
  fillTokens,
  resolveDue,
  type Facts,
  type Flow,
  type FlowAction,
  type FlowEvent,
} from "@/lib/obligations/flows";
import {
  createObligation,
  patchObligationRecord,
  type ObligationPatch,
} from "@/lib/obligations/service";
import { deliverWebhook } from "@/lib/obligations/webhooks";
import { dueInfo, isClosed, type Obligation } from "@/lib/obligations/types";

export interface RunEntry {
  id: string;
  at: string;
  flowId: string;
  flowName: string;
  event: FlowEvent;
  /** What it fired on, for example "OBL-0003" or "CTR-0002". */
  subject: string;
  /** One line per action. */
  results: string[];
}

interface LogBlob {
  entries: RunEntry[];
  fired: string[];
}

const MAX_ENTRIES = 60;
const MAX_FIRED = 400;
const logKey = (sid: string) => `s:${sid}:flowlog`;

async function loadLog(ctx: HandlerCtx): Promise<LogBlob> {
  const raw = await ctx.store.get(logKey(ctx.sid));
  return raw ? (JSON.parse(raw) as LogBlob) : { entries: [], fired: [] };
}

async function saveLog(ctx: HandlerCtx, log: LogBlob): Promise<void> {
  log.entries = log.entries.slice(0, MAX_ENTRIES);
  log.fired = log.fired.slice(-MAX_FIRED);
  await ctx.store.set(logKey(ctx.sid), JSON.stringify(log), SESSION_TTL_SECONDS);
}

export const listRunLog = async (ctx: HandlerCtx) => (await loadLog(ctx)).entries;

interface State {
  log: LogBlob;
  fired: Set<string>;
  budget: number;
  today: string;
}

type Ev =
  | {
      type: "contract_signed";
      contract: Contract;
      order: Order | null;
      account: Account | null;
      termEnd: string | null;
    }
  | {
      type: "record_created" | "record_updated";
      record: ObjectRecord;
      def: ObjectDef;
    }
  | {
      type: Exclude<FlowEvent, "contract_signed" | "record_created" | "record_updated">;
      obligation: Obligation;
    };

type RecEv = Extract<Ev, { type: "record_created" | "record_updated" }>;
const isRec = (ev: Ev): ev is RecEv => ev.type === "record_created" || ev.type === "record_updated";

function factsFor(ev: Ev, today: string): Facts {
  if (ev.type === "contract_signed") {
    const months = ev.order ? Math.max(0, ...ev.order.lines.map((l) => l.termMonths)) : 0;
    return {
      "contract.kind": ev.contract.kind,
      "contract.termMonths": months,
      "account.country": ev.account?.address.country ?? null,
      "order.currency": ev.order?.currency ?? null,
    };
  }
  if (isRec(ev)) {
    const facts: Facts = { "record.name": ev.record.name };
    for (const f of ev.def.fields) {
      const v = ev.record.values[f.id];
      facts[`record.${f.id}`] = typeof v === "boolean" ? String(v) : (v ?? null);
    }
    return facts;
  }
  const o = ev.obligation;
  return {
    "obligation.type": o.type,
    "obligation.priority": o.priority,
    "obligation.owner": o.owner,
    "obligation.status": o.status,
    "obligation.source": o.source,
    "obligation.daysToDue": dueInfo(o, today).daysToDue,
    "obligation.linkKind": o.link?.kind ?? "none",
  };
}

async function execute(
  ctx: HandlerCtx,
  ev: Ev,
  a: FlowAction,
  st: State,
  depth: number,
  flow: { id: string; name: string },
): Promise<string> {
  const tokens: Record<string, string> =
    ev.type === "contract_signed"
      ? { contract: ev.contract.number, account: ev.account?.name ?? "the customer" }
      : isRec(ev)
        ? { record: ev.record.name, object: ev.def.label }
        : { obligation: ev.obligation.number };
  const link =
    ev.type === "contract_signed"
      ? { kind: "contract" as const, id: ev.contract.id }
      : isRec(ev)
        ? null
        : (ev.obligation.link ?? null);

  if (a.type === "create_obligation") {
    if (depth >= MAX_DEPTH) return "Skipped: flows triggered too many levels deep";
    const created = await createObligation(ctx, {
      title: fillTokens(a.title, tokens).slice(0, 140),
      type: a.obType,
      owner: a.owner,
      priority: a.priority,
      dueDate: resolveDue(a, st.today, ev.type === "contract_signed" ? ev.termEnd : null),
      link,
      source: ev.type === "contract_signed" ? "contract" : "flow",
    });
    await fire(ctx, { type: "obligation_created", obligation: created }, st, depth + 1);
    return `Created ${created.number}: ${created.title}`;
  }

  if (a.type === "webhook") {
    const data = isRec(ev)
      ? {
          object: ev.def.api,
          record: { id: ev.record.id, name: ev.record.name, values: ev.record.values },
        }
      : ev.type === "contract_signed"
        ? {
            contract: {
              id: ev.contract.id,
              number: ev.contract.number,
              kind: ev.contract.kind,
              accountId: ev.contract.accountId,
            },
            account: ev.account?.name ?? null,
            termEnd: ev.termEnd,
          }
        : {
            obligation: {
              id: ev.obligation.id,
              number: ev.obligation.number,
              title: ev.obligation.title,
              type: ev.obligation.type,
              status: ev.obligation.status,
              priority: ev.obligation.priority,
              owner: ev.obligation.owner,
              dueDate: ev.obligation.dueDate,
              link: ev.obligation.link,
            },
          };
    return deliverWebhook(ctx, { url: a.url, flow, event: ev.type, data });
  }

  if (a.type === "create_task") {
    const t = new Date().toISOString();
    const task: ManualTask = {
      id: newId("tsk"),
      title: fillTokens(a.title, tokens).slice(0, 120),
      note: "Created by a flow.",
      dueDate: addDaysIso(st.today, a.dueOffsetDays),
      status: "open",
      link: link ?? null,
      createdAt: t,
      updatedAt: t,
      completedAt: null,
    };
    await putRecord(ctx, "task", task, true);
    return `Created task: ${task.title}`;
  }

  if (a.type === "set_field") {
    if (!isRec(ev)) return "Skipped: only record triggers have a record to change";
    // Re-read: an earlier action may have changed it.
    const cur = await getRecord<ObjectRecord>(ctx, "objrec", ev.record.id);
    if (!cur) return "Skipped: the record no longer exists";
    const key = a.field.replace(/^record\./, "");
    const field = ev.def.fields.find((f) => f.id === key);
    if (!field) return `Skipped: the field "${key}" no longer exists`;
    const raw = field.type === "checkbox" ? a.value === "true" : fillTokens(a.value, tokens);
    const { values, errors } = validateValues(ev.def.fields, { ...cur.values, [key]: raw });
    if (errors[key]) return `Skipped: ${field.label}: ${errors[key]}`;
    if (JSON.stringify(values[key]) === JSON.stringify(cur.values[key]))
      return `${cur.name}: ${field.label} is already ${String(values[key])}`;
    const next: ObjectRecord = {
      ...cur,
      values: { ...cur.values, [key]: values[key]! },
      updatedAt: new Date().toISOString(),
    };
    await putRecord(ctx, "objrec", next, false);
    if (depth < MAX_DEPTH)
      await fire(ctx, { type: "record_updated", record: next, def: ev.def }, st, depth + 1);
    return `${cur.name}: set ${field.label} to ${String(values[key])}`;
  }
  if (ev.type === "contract_signed" || isRec(ev)) return "Skipped: no obligation to change";
  // Re-read: an earlier action in this flow may have changed it.
  const current = await getRecord<Obligation>(ctx, "obligation", ev.obligation.id);
  if (!current) return "Skipped: the obligation no longer exists";
  const patch: ObligationPatch =
    a.type === "set_owner"
      ? { owner: a.owner }
      : a.type === "set_priority"
        ? { priority: a.priority }
        : { status: a.status };
  const next = await patchObligationRecord({ ...ctx, actor: "Flow" }, current, patch);
  if (patch.status && patch.status !== current.status && depth < MAX_DEPTH)
    await fire(ctx, { type: "obligation_status_changed", obligation: next }, st, depth + 1);
  return `${current.number}: ${describeAction(a)}`;
}

async function fire(ctx: HandlerCtx, ev: Ev, st: State, depth: number): Promise<void> {
  const flows = (await listRecords<Flow>(ctx, "flow")).filter(
    (f) =>
      f.enabled &&
      f.event === ev.type &&
      (!isRec(ev) || f.objectId === ev.def.id) &&
      (ev.type !== "obligation_status_changed" ||
        f.toStatus === null ||
        f.toStatus === ev.obligation.status),
  );
  if (flows.length === 0) return;
  const facts = factsFor(ev, st.today);
  for (const f of flows) {
    if (!allMatch(f.conditions, facts)) continue;
    if (st.budget <= 0) return;
    // Time driven events fire once per flow, obligation and due date.
    if (ev.type === "obligation_due_soon" || ev.type === "obligation_overdue") {
      const key = `${f.id}:${ev.type}:${ev.obligation.id}:${ev.obligation.dueDate}`;
      if (st.fired.has(key)) continue;
      st.fired.add(key);
      st.log.fired.push(key);
    }
    st.budget--;
    const results: string[] = [];
    for (const a of f.actions) {
      try {
        results.push(await execute(ctx, ev, a, st, depth, { id: f.id, name: f.name }));
      } catch (e) {
        results.push(`Failed: ${e instanceof Error ? e.message : "unknown error"}`);
      }
    }
    st.log.entries.unshift({
      id: newId("run"),
      at: new Date().toISOString(),
      flowId: f.id,
      flowName: f.name,
      event: ev.type,
      subject:
        ev.type === "contract_signed"
          ? ev.contract.number
          : isRec(ev)
            ? ev.record.name
            : ev.obligation.number,
      results,
    });
  }
}

async function run<T>(ctx: HandlerCtx, body: (st: State) => Promise<T>): Promise<T> {
  const log = await loadLog(ctx);
  const st: State = {
    log,
    fired: new Set(log.fired),
    budget: MAX_FIRINGS_PER_EVENT,
    today: todayIso(),
  };
  try {
    return await body(st);
  } finally {
    await saveLog(ctx, log).catch(() => {});
  }
}

/** Create an obligation and route it through the "created" flows. */
export async function createWithFlows(
  ctx: HandlerCtx,
  input: Parameters<typeof createObligation>[1],
): Promise<Obligation> {
  const ob = await createObligation(ctx, input);
  await run(ctx, (st) => fire(ctx, { type: "obligation_created", obligation: ob }, st, 0));
  return (await getRecord<Obligation>(ctx, "obligation", ob.id)) ?? ob;
}

/** Change an obligation and route a status change through the "changes status" flows. */
export async function updateWithFlows(
  ctx: HandlerCtx,
  ob: Obligation,
  patch: ObligationPatch,
): Promise<Obligation> {
  const next = await patchObligationRecord(ctx, ob, patch);
  if (patch.status && patch.status !== ob.status)
    await run(ctx, (st) =>
      fire(ctx, { type: "obligation_status_changed", obligation: next }, st, 0),
    );
  return (await getRecord<Obligation>(ctx, "obligation", ob.id)) ?? next;
}

/** After a contract signs: produce the post-signature obligations. Never throws into the signing call. */
export async function fireContractSigned(ctx: HandlerCtx, contract: Contract): Promise<void> {
  try {
    const [order, account] = await Promise.all([
      getRecord<Order>(ctx, "order", contract.orderId),
      getRecord<Account>(ctx, "account", contract.accountId),
    ]);
    const months = order ? Math.max(0, ...order.lines.map((l) => l.termMonths)) : 0;
    const termEnd = months > 0 ? addMonths(contract.effectiveDate, months) : null;
    await run(ctx, (st) =>
      fire(ctx, { type: "contract_signed", contract, order, account, termEnd }, st, 0),
    );
  } catch (e) {
    console.error("[flows] contract_signed failed", {
      requestId: ctx.requestId,
      error: e instanceof Error ? e.message : "unknown",
    });
  }
}

/** After a custom record is created or changed. Never throws into the request that caused it. */
export async function fireRecordEvent(
  ctx: HandlerCtx,
  type: "record_created" | "record_updated",
  record: ObjectRecord,
  def: ObjectDef,
): Promise<void> {
  try {
    await run(ctx, (st) => fire(ctx, { type, record, def }, st, 0));
  } catch (e) {
    console.error("[flows] record event failed", {
      requestId: ctx.requestId,
      error: e instanceof Error ? e.message : "unknown",
    });
  }
}

/** Evaluate the time driven flows. Called when obligations or flows are read; idempotent. */
export async function runTick(ctx: HandlerCtx): Promise<void> {
  const flows = (await listRecords<Flow>(ctx, "flow")).filter(
    (f) => f.enabled && (f.event === "obligation_overdue" || f.event === "obligation_due_soon"),
  );
  if (flows.length === 0) return;
  const obligations = (await listRecords<Obligation>(ctx, "obligation")).filter(
    (o) => !isClosed(o.status),
  );
  await run(ctx, async (st) => {
    for (const o of obligations) {
      const { overdue, daysToDue } = dueInfo(o, st.today);
      if (overdue) await fire(ctx, { type: "obligation_overdue", obligation: o }, st, 0);
      else if (daysToDue !== null && daysToDue <= 7)
        await fire(ctx, { type: "obligation_due_soon", obligation: o }, st, 0);
    }
  });
}

/** Adds the starter flows once per session (and again on request when none are left). */
export async function seedStarterFlows(ctx: HandlerCtx, force = false): Promise<number> {
  const meta = `s:${ctx.sid}:meta`;
  if (!force && (await ctx.store.hget(meta, "flows:starter"))) return 0;
  await ctx.store.hset(meta, { "flows:starter": "1" });
  const have = new Set((await listRecords<Flow>(ctx, "flow")).map((f) => f.name));
  const t = new Date().toISOString();
  let n = 0;
  for (const f of STARTER_FLOWS) {
    if (have.has(f.name)) continue;
    await putRecord(ctx, "flow", { ...f, id: newId("flw"), createdAt: t, updatedAt: t }, true);
    n++;
  }
  return n;
}
