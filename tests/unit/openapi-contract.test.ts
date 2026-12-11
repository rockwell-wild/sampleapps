import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { chatEnv, readChunks, toolOutputs } from "../helpers/chat";

/**
 * Contract test: real handlers, called through the same route adapter the app mounts, must answer
 * with bodies that `public/openapi.json` (the published file, not the zod schemas behind it)
 * describes. Every operation the document types is called at least once. Together with
 * `API_CHECK_RESPONSES=1` (every success body any test produces is checked against its schema) and
 * the up-to-date check in `openapi.test.ts`, the document cannot drift from what the API returns.
 */

chatEnv();
vi.mock("botid/server", () => ({ checkBotId: vi.fn(async () => ({ isBot: false })) }));

const { toRoute } = await import("@/lib/api/endpoint");
const { openApiPath } = await import("@/lib/api/openapi");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/catalog")),
  ...(await import("@/lib/api/endpoints/pricing")),
  ...(await import("@/lib/api/endpoints/session")),
  ...(await import("@/lib/api/endpoints/contracts")),
  ...(await import("@/lib/api/endpoints/amendments")),
  ...(await import("@/lib/api/endpoints/assets")),
  ...(await import("@/lib/api/endpoints/obligations")),
  ...(await import("@/lib/api/endpoints/tasks")),
  ...(await import("@/lib/api/endpoints/notes")),
  ...(await import("@/lib/api/endpoints/reports")),
  ...(await import("@/lib/api/endpoints/dashboards")),
  ...(await import("@/lib/api/endpoints/flows")),
  ...(await import("@/lib/api/endpoints/objects")),
  ...(await import("@/lib/api/endpoints/bin")),
  ...(await import("@/lib/api/endpoints/activity")),
  ...(await import("@/lib/api/endpoints/related")),
  ...(await import("@/lib/api/endpoints/search")),
  ...(await import("@/lib/api/endpoints/access")),
  ...(await import("@/lib/api/endpoints/navigation")),
  ...(await import("@/lib/api/endpoints/samples")),
  ...(await import("@/lib/api/endpoints/sync")),
  ...(await import("@/lib/api/endpoints/transfer")),
  ...(await import("@/lib/api/endpoints/webhooks")),
  ...(await import("@/lib/api/endpoints/workspace")),
  ...(await import("@/lib/api/endpoints/export")),
  ...(await import("@/lib/api/endpoints/chat")),
  ...(await import("@/lib/api/endpoints/dealdesk")),
  ...(await import("@/lib/api/endpoints/handoff")),
};
const { POST: chatTurn } = await import("@/app/api/chat/route");
const { saveRequest } = await import("@/lib/dealdesk/store");
const { createHandoff } = await import("@/lib/dealdesk/handoff");
const { getStore } = await import("@/lib/store");
const { docText, parseDoc } = await import("@/lib/editor/changes");
const { hashDocument } = await import("@/lib/hash");
const { ASSIGNEE_NAMES } = await import("@/lib/tasks/roster");
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

type Json = Record<string, any>;
const spec = JSON.parse(
  readFileSync(path.resolve(__dirname, "../../public/openapi.json"), "utf8"),
) as Json;

/** The 2XX schema of an operation, with `#/components/schemas/X` refs resolved inside it. */
function successSchema(op: Json): z.ZodType | null {
  const s = op.responses["2XX"].content["application/json"].schema as Json;
  const ref = s.$ref as string | undefined;
  if (!ref?.startsWith("#/components/schemas/")) return null;
  const doc = JSON.parse(
    JSON.stringify({ ...s, $defs: spec.components.schemas }).replaceAll(
      "#/components/schemas/",
      "#/$defs/",
    ),
  );
  return z.fromJSONSchema(doc);
}

const typed = new Map<string, z.ZodType>();
for (const ops of Object.values(spec.paths as Json))
  for (const op of Object.values(ops as Json)) {
    const schema = successSchema(op as Json);
    if (schema) typed.set((op as Json).operationId, schema);
  }
const called = new Set<string>();

type Def = Parameters<typeof toRoute>[0];
let cookie = "";

async function hit(def: Def, url: string, body?: unknown, params: Record<string, string> = {}) {
  __resetMemoryLimiter();
  const op = spec.paths[openApiPath(def.path)]?.[def.method.toLowerCase()];
  expect(op, `${def.name} is in the document`).toBeTruthy();
  const res = await toRoute(def)(
    new Request(`http://localhost${url}`, {
      method: def.method,
      headers: { cookie, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  );
  const json = (await res.json()) as any;
  expect(res.status, `${def.name}: ${JSON.stringify(json).slice(0, 300)}`).toBeLessThan(300);
  const schema = typed.get(def.name);
  if (schema) {
    const parsed = schema.safeParse(json);
    expect(
      parsed.success,
      `${def.name} answered outside the document: ${parsed.error?.issues
        .slice(0, 3)
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
    ).toBe(true);
    called.add(def.name);
  }
  return json;
}

describe("responses match public/openapi.json", () => {
  it("for the session, catalog, pricing, accounts and orders", async () => {
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    await hit(ep.getSession, "/api/v1/session");

    const { data: products } = await hit(ep.listProducts, "/api/v1/catalog/products");
    const configurable = products.find((p: Json) => p.kind === "configurable");
    const ramp = products.find((p: Json) => p.kind === "ramp");
    const simple = products.find((p: Json) => p.kind === "standalone" && p.billing === "annual");
    const full = await hit(
      ep.getProductEndpoint,
      `/api/v1/catalog/products/${configurable.id}`,
      undefined,
      {
        id: configurable.id,
      },
    );
    await hit(
      ep.configureProduct,
      `/api/v1/catalog/products/${configurable.id}/configure`,
      { qty: full.defaultQty, selection: full.defaultSelection ?? {} },
      { id: configurable.id },
    );
    const rampFull = await hit(
      ep.getProductEndpoint,
      `/api/v1/catalog/products/${ramp.id}`,
      undefined,
      {
        id: ramp.id,
      },
    );
    await hit(ep.quoteLine, "/api/v1/pricing/quote", {
      productId: ramp.id,
      qty: rampFull.defaultQty,
      termMonths: rampFull.defaultTermMonths,
      adjust: { discountBps: 500, rampPeriod: "quarterly" },
    });

    const acc = await hit(ep.createAccount, "/api/v1/accounts", { seed: "Contract" });
    await hit(ep.listAccounts, "/api/v1/accounts");
    await hit(ep.getAccount, `/api/v1/accounts/${acc.id}`, undefined, { id: acc.id });
    await hit(
      ep.patchAccount,
      `/api/v1/accounts/${acc.id}`,
      { name: "Renamed Co" },
      { id: acc.id },
    );
    await hit(ep.regenerateAccount, `/api/v1/accounts/${acc.id}/regenerate`, undefined, {
      id: acc.id,
    });

    const order = await hit(ep.createOrder, "/api/v1/orders", { accountId: acc.id });
    const id = order.id as string;
    const line = (body: Json) => ({ qty: body.defaultQty, termMonths: body.defaultTermMonths });
    let o = await hit(
      ep.addOrderLine,
      `/api/v1/orders/${id}/lines`,
      { productId: configurable.id, ...line(full), selection: full.defaultSelection ?? {} },
      { id },
    );
    const batch = await hit(
      ep.addOrderLinesBatch,
      `/api/v1/orders/${id}/lines/batch`,
      {
        lines: [
          { productId: ramp.id, ...line(rampFull) },
          { productId: simple.id, qty: 5, termMonths: 12, group: "Extras" },
        ],
      },
      { id },
    );
    const [rampLine, simpleLine] = batch.added as Json[];
    o = await hit(
      ep.adjustOrderLine,
      `/api/v1/orders/${id}/lines/${rampLine!.id}`,
      { discountBps: 2500, discountReason: "Competitive", rev: batch.rev },
      { id, lineId: rampLine!.id },
    );
    const edited = await hit(
      ep.editOrderLinesBatch,
      `/api/v1/orders/${id}/lines`,
      { edits: [{ lineId: simpleLine!.id, qty: 7 }], rev: o.rev },
      { id },
    );
    await hit(
      ep.arrangeOrderLines,
      `/api/v1/orders/${id}/arrange`,
      {
        order: [simpleLine!.id, rampLine!.id, o.lines[0].id],
        groups: { [rampLine!.id]: "Platform" },
        rev: edited.rev,
      },
      { id },
    );
    const requested = await hit(
      ep.decideOrderApproval,
      `/api/v1/orders/${id}/approval`,
      { action: "request" },
      { id },
    );
    const done = await hit(
      ep.finalizeOrder,
      `/api/v1/orders/${id}/finalize`,
      { rev: requested.rev },
      { id },
    );
    expect(done.finalized.key).toBeTruthy();
    await hit(
      ep.planOrderPricing,
      `/api/v1/orders/${id}/price-plan`,
      { mode: "target", targetNetMinor: 1000 },
      { id },
    );
    await hit(ep.planOrderPricing, `/api/v1/orders/${id}/price-plan`, { mode: "smart" }, { id });
    await hit(ep.listOrders, "/api/v1/orders");
    await hit(ep.getOrder, `/api/v1/orders/${id}`, undefined, { id });
    await hit(
      ep.removeOrderLinesBatch,
      `/api/v1/orders/${id}/lines/remove`,
      { lineIds: [simpleLine!.id] },
      { id },
    );
    await hit(ep.removeOrderLine, `/api/v1/orders/${id}/lines/${rampLine!.id}`, undefined, {
      id,
      lineId: rampLine!.id,
    });
    await hit(ep.resetSession, "/api/v1/session/reset");
  });

  it("for contracts, amendments, obligations, tasks and notes", async () => {
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    const acc = await hit(ep.createAccount, "/api/v1/accounts", {});
    const order = await hit(ep.createOrder, "/api/v1/orders", { accountId: acc.id });
    const oid = order.id as string;
    await hit(
      ep.addOrderLine,
      `/api/v1/orders/${oid}/lines`,
      { productId: "pinecrest-analytics", qty: 120, termMonths: 12 },
      { id: oid },
    );

    let c = await hit(ep.createContract, "/api/v1/contracts", { orderId: oid });
    const id = c.id as string;
    await hit(ep.listContracts, "/api/v1/contracts");
    await hit(ep.getContract, `/api/v1/contracts/${id}`, undefined, { id });
    await hit(ep.getContractApproval, `/api/v1/contracts/${id}/approval`, undefined, { id });
    c = await hit(
      ep.saveDocument,
      `/api/v1/contracts/${id}/document`,
      {
        doc: c.doc,
        changeMeta: c.changeMeta,
        comments: c.comments,
        threads: c.threads,
        note: "Checked",
        rev: c.rev,
      },
      { id },
    );
    const text = docText(parseDoc(c.doc));
    const word = text.match(/\b[A-Za-z]{6,}\b/g)!.find((w) => text.split(w).length === 2)!;
    const suggested = await hit(
      ep.suggestEdit,
      `/api/v1/contracts/${id}/suggestions`,
      { find: word, replace: `${word} (as amended)` },
      { id },
    );
    const changeId = suggested.changeId as string;
    c = await hit(
      ep.resolveContractChange,
      `/api/v1/contracts/${id}/changes/${changeId}`,
      { action: "accept" },
      { id, changeId },
    );
    await hit(ep.getContractVersion, `/api/v1/contracts/${id}/versions/${c.version}`, undefined, {
      id,
      n: String(c.version),
    });
    c = await hit(
      ep.inviteReviewer,
      `/api/v1/contracts/${id}/invites`,
      { name: "Pat Reviewer", email: "pat@reviewer.example" },
      { id },
    );
    // Inviting a reviewer moved it to in_review.
    expect(c.status).toBe("in_review");
    c = await hit(
      ep.transitionContract,
      `/api/v1/contracts/${id}/transition`,
      { to: "approved" },
      { id },
    );
    c = await hit(
      ep.signContractEndpoint,
      `/api/v1/contracts/${id}/sign`,
      {
        typedName: "Pat Example",
        consent: true,
        documentHash: await hashDocument(parseDoc(c.doc).toJSON()),
      },
      { id },
    );
    expect(c.status).toBe("active");

    const assets = await hit(ep.listAssets, "/api/v1/assets");
    const asset = assets.data[0] as Json;
    let a = await hit(
      ep.createAmendment,
      `/api/v1/contracts/${id}/amendments`,
      { mode: "lines" },
      { id },
    );
    const aid = a.id as string;
    a = await hit(
      ep.patchAmendment,
      `/api/v1/amendments/${aid}`,
      { ops: [{ op: "changeQty", assetId: asset.id, qty: asset.qty + 5 }] },
      { id: aid },
    );
    expect(a.delta.changed.length).toBe(1);
    await hit(ep.listAmendments, "/api/v1/amendments");
    await hit(ep.getAmendment, `/api/v1/amendments/${aid}`, undefined, { id: aid });
    await hit(ep.createAmendmentContract, `/api/v1/amendments/${aid}/contract`, undefined, {
      id: aid,
    });
    await hit(ep.startRenewal, `/api/v1/contracts/${id}/renewal`, {}, { id });

    const link = { kind: "contract", id };
    const ob = await hit(ep.createObligationEndpoint, "/api/v1/obligations", {
      title: "Send the onboarding plan",
      dueDate: "2030-01-15",
      link,
    });
    await hit(
      ep.patchObligation,
      `/api/v1/obligations/${ob.id}`,
      { status: "done", completionNote: "Sent" },
      { id: ob.id },
    );
    await hit(ep.listObligations, "/api/v1/obligations");
    await hit(ep.deleteObligation, `/api/v1/obligations/${ob.id}`, undefined, { id: ob.id });

    const t = await hit(ep.createTask, "/api/v1/tasks", {
      title: "Call the buyer",
      link: { kind: "order", id: oid },
      assignee: ASSIGNEE_NAMES[0],
    });
    await hit(ep.remindTask, `/api/v1/tasks/${t.id}/remind`, { message: "Today?" }, { id: t.id });
    await hit(ep.patchTask, `/api/v1/tasks/${t.id}`, { status: "done" }, { id: t.id });
    await hit(ep.listTasks, "/api/v1/tasks");
    await hit(ep.deleteTask, `/api/v1/tasks/${t.id}`, undefined, { id: t.id });

    const n = await hit(ep.createNote, "/api/v1/notes", { ...link, body: "Signed on time." });
    await hit(ep.listNotes, `/api/v1/notes?kind=contract&id=${id}`);
    await hit(ep.getAsset, `/api/v1/assets/${asset.id}`, undefined, { id: asset.id });
    const activity = await hit(ep.activityEndpoint, `/api/v1/activity?kind=contract&id=${id}`);
    expect(activity.data.some((e: Json) => e.type === "note")).toBe(true);
    const related = await hit(ep.listRelated, `/api/v1/related?type=contract&id=${id}`);
    expect(related.data.length).toBeGreaterThan(0);
    const found = await hit(ep.searchEndpoint, `/api/v1/search?q=${encodeURIComponent(c.number)}`);
    expect(found.data.length).toBeGreaterThan(0);
    await hit(ep.deleteNote, `/api/v1/notes/${n.id}`, undefined, { id: n.id });
  });

  it("for reports and dashboards", async () => {
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    await hit(ep.reportSources, "/api/v1/reports/sources");
    const reports = (await hit(ep.listReports, "/api/v1/reports")).data as Json[];
    // Every standard report, so every result shape (tabular, summary with groups, matrix) is checked.
    const formats = new Set<string>();
    for (const r of reports.filter((x) => x.standard)) {
      const run = await hit(ep.runSaved, `/api/v1/reports/${r.id}/run`, undefined, { id: r.id });
      formats.add(run.result.format);
    }
    expect([...formats].sort()).toEqual(["matrix", "summary", "tabular"]);

    const std = await hit(ep.getReport, `/api/v1/reports/${reports[0]!.id}`, undefined, {
      id: reports[0]!.id,
    });
    const { id: _id, standard: _std, ...def } = std;
    void _id;
    void _std;
    await hit(ep.runAdHoc, "/api/v1/reports/run", { report: def, scope: "mine" });
    let mine = await hit(ep.createReport, "/api/v1/reports", { ...def, name: "My copy" });
    const rid = mine.id as string;
    await hit(ep.getReport, `/api/v1/reports/${rid}`, undefined, { id: rid });
    mine = await hit(
      ep.patchReport,
      `/api/v1/reports/${rid}`,
      { name: "Renamed", rev: mine.rev },
      { id: rid },
    );

    const dashboards = (await hit(ep.listDashboards, "/api/v1/dashboards")).data as Json[];
    const stdDash = dashboards.find((d) => d.standard)!;
    await hit(ep.getDashboard, `/api/v1/dashboards/${stdDash.id}`, undefined, { id: stdDash.id });
    await hit(
      ep.runDashboard,
      `/api/v1/dashboards/${stdDash.id}/run`,
      { range: "this_year", scope: "all" },
      { id: stdDash.id },
    );
    let dash = await hit(ep.createDashboard, "/api/v1/dashboards", {
      name: "Mine",
      description: "",
      filters: ["industry"],
      components: [
        {
          id: "c1",
          title: "My report",
          reportId: rid,
          type: "table",
          measure: 0,
          width: 2,
          goal: null,
        },
      ],
    });
    const did = dash.id as string;
    dash = await hit(
      ep.patchDashboard,
      `/api/v1/dashboards/${did}`,
      { name: "Mine, renamed", rev: dash.rev },
      { id: did },
    );
    await hit(ep.runDashboard, `/api/v1/dashboards/${did}/run`, {}, { id: did });
    await hit(ep.deleteDashboard, `/api/v1/dashboards/${did}`, undefined, { id: did });
    await hit(ep.deleteReport, `/api/v1/reports/${rid}`, undefined, { id: rid });
  });

  it("for flows, custom objects and the recycle bin", async () => {
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    await hit(ep.restoreStarterFlows, "/api/v1/flows/starter");
    let obj = await hit(ep.createObject, "/api/v1/objects", {
      api: "site_visit",
      label: "Site visit",
      plural: "Site visits",
      description: "A visit to a customer site.",
      fields: [
        {
          id: "stage",
          label: "Stage",
          type: "picklist",
          required: false,
          options: ["Open", "Done"],
        },
        { id: "hours", label: "Hours", type: "number", required: false },
      ],
    });
    const objId = obj.id as string;
    await hit(ep.listObjects, "/api/v1/objects");
    await hit(ep.getObject, `/api/v1/objects/${objId}`, undefined, { id: objId });
    obj = await hit(
      ep.patchObject,
      `/api/v1/objects/${objId}`,
      { description: "A visit.", rev: obj.rev },
      { id: objId },
    );

    let flow = await hit(ep.createFlow, "/api/v1/flows", {
      name: "Close new visits",
      enabled: true,
      event: "record_created",
      objectId: objId,
      toStatus: null,
      conditions: [],
      actions: [{ type: "set_field", field: "record.stage", value: "Done" }],
    });
    const fid = flow.id as string;

    let rec = await hit(
      ep.createObjectRecord,
      `/api/v1/objects/${objId}/records`,
      { name: "First visit", values: { stage: "Open", hours: 2 } },
      { id: objId },
    );
    expect(rec.values.stage).toBe("Done");
    const recId = rec.id as string;
    await hit(ep.listObjectRecords, `/api/v1/objects/${objId}/records`, undefined, { id: objId });
    await hit(ep.getObjectRecord, `/api/v1/records/${recId}`, undefined, { id: recId });
    rec = await hit(
      ep.patchObjectRecord,
      `/api/v1/records/${recId}`,
      { name: "First visit, rescheduled", rev: rec.rev },
      { id: recId },
    );
    const flows = await hit(ep.listFlows, "/api/v1/flows");
    expect(flows.log.some((r: Json) => r.flowId === fid)).toBe(true);
    flow = await hit(
      ep.patchFlow,
      `/api/v1/flows/${fid}`,
      { enabled: false, rev: flow.rev },
      { id: fid },
    );
    await hit(ep.deleteFlow, `/api/v1/flows/${fid}`, undefined, { id: fid });
    await hit(ep.deleteObjectRecord, `/api/v1/records/${recId}`, undefined, { id: recId });
    await hit(
      ep.createObjectRecord,
      `/api/v1/objects/${objId}/records`,
      { name: "Second visit" },
      { id: objId },
    );
    const gone = await hit(ep.deleteObject, `/api/v1/objects/${objId}`, undefined, { id: objId });
    expect(gone.recordsDeleted).toBe(1);

    // An account with an unsigned contract: deleting it takes the order and the contract along.
    await hit(ep.createAccount, "/api/v1/accounts", {});
    const acc = await hit(ep.createAccount, "/api/v1/accounts", {});
    const order = await hit(ep.createOrder, "/api/v1/orders", { accountId: acc.id });
    const oid = order.id as string;
    await hit(
      ep.addOrderLine,
      `/api/v1/orders/${oid}/lines`,
      { productId: "pinecrest-analytics", qty: 10, termMonths: 12 },
      { id: oid },
    );
    const c = await hit(ep.createContract, "/api/v1/contracts", { orderId: oid });
    const cid = c.id as string;
    await hit(ep.deleteContractEndpoint, `/api/v1/contracts/${cid}`, undefined, { id: cid });
    await hit(ep.binRestore, `/api/v1/bin/contract/${cid}/restore`, undefined, {
      kind: "contract",
      id: cid,
    });
    await hit(ep.deleteAccountEndpoint, `/api/v1/accounts/${acc.id}`, undefined, { id: acc.id });
    const bin = await hit(ep.binList, "/api/v1/bin");
    expect(bin.data.find((b: Json) => b.id === oid)?.via?.id).toBe(acc.id);
    await hit(ep.binRestore, `/api/v1/bin/account/${acc.id}/restore`, undefined, {
      kind: "account",
      id: acc.id,
    });
    // Restoring the account brought its order and contract back; deleting the order takes the contract.
    await hit(ep.deleteOrderEndpoint, `/api/v1/orders/${oid}`, undefined, { id: oid });
    await hit(ep.binPurge, `/api/v1/bin/contract/${cid}`, undefined, { kind: "contract", id: cid });
    const emptied = await hit(ep.binEmpty, "/api/v1/bin");
    expect(emptied.removed).toBeGreaterThan(0);
  });

  it("for access, navigation, samples, sync, ownership, webhooks, workspaces and export", async () => {
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    const access = await hit(ep.getAccess, "/api/v1/access");
    let set = await hit(ep.createPermset, "/api/v1/access/permission-sets", {
      name: "Exports",
      permissions: ["data:export"],
    });
    const psid = set.id as string;
    set = await hit(
      ep.patchPermset,
      `/api/v1/access/permission-sets/${psid}`,
      { description: "Lets a rep export.", rev: set.rev },
      { id: psid },
    );
    await hit(ep.listPermsets, "/api/v1/access/permission-sets");
    const rep = access.users.find((u: Json) => u.profile === "rep");
    const asRep = await hit(ep.putAccess, "/api/v1/access", { user: rep.id, sets: [psid] });
    expect(asRep.permissions).toContain("data:export");
    await hit(ep.putAccess, "/api/v1/access", { user: access.user });
    await hit(ep.deletePermset, `/api/v1/access/permission-sets/${psid}`, undefined, { id: psid });

    const nav = await hit(ep.getNavigation, "/api/v1/admin/navigation");
    const keys = nav.items.map((i: Json) => i.key) as string[];
    await hit(ep.putNavigation, "/api/v1/admin/navigation", {
      order: [...keys].reverse(),
      hidden: ["bin"],
      labels: { orders: "Deals" },
    });
    await hit(ep.resetNavigation, "/api/v1/admin/navigation");

    const sample = await hit(ep.loadSample, "/api/v1/samples", { kind: "portfolio" });
    const oid = sample.orderIds[0] as string;
    await hit(ep.previewOrderSync, `/api/v1/orders/${oid}/sync`, undefined, { id: oid });
    await hit(ep.sendOrderSync, `/api/v1/orders/${oid}/sync`, {}, { id: oid });
    const hooks = await hit(ep.listWebhooks, "/api/v1/webhooks");
    expect(hooks.data.length).toBe(2);
    const seller = access.users.find((u: Json) => u.profile === "rep" && u.id !== rep.id);
    await hit(ep.transferOwner, "/api/v1/owner", {
      kind: "account",
      id: sample.accountIds[0],
      owner: seller.id,
      cascade: true,
    });

    const dump = await hit(ep.exportEndpoint, "/api/v1/export");
    expect(dump.counts.orders).toBe(dump.records.orders.length);

    await hit(ep.workspaceStatus, "/api/v1/workspace");
    const share = await hit(ep.workspaceShare, "/api/v1/workspace/share");
    await hit(ep.workspaceJoin, "/api/v1/workspace/join", { code: share.code });
    await hit(ep.workspaceLeave, "/api/v1/workspace/leave");
  });

  it("for the assistant and the deal desk", async () => {
    const sid = newSessionId();
    cookie = `sid=${await signSessionId(sid, "s".repeat(40))}`;
    await hit(ep.chatStatus, "/api/v1/chat/status");
    const acc = await hit(ep.createAccount, "/api/v1/accounts", {});
    const order = await hit(ep.createOrder, "/api/v1/orders", { accountId: acc.id });
    await hit(
      ep.addOrderLine,
      `/api/v1/orders/${order.id}/lines`,
      { productId: "pinecrest-analytics", qty: 10, termMonths: 12 },
      { id: order.id },
    );
    // One scripted turn: the discount comes back as an action waiting for the visitor.
    __resetMemoryLimiter();
    const chunks = await readChunks(
      await chatTurn(
        new Request("http://localhost/api/chat", {
          method: "POST",
          headers: {
            cookie,
            "content-type": "application/json",
            "x-vercel-forwarded-for": "198.51.100.71",
          },
          body: JSON.stringify({ message: `Give ${order.id} a 10% discount` }),
        }),
      ),
    );
    const actionId = toolOutputs(chunks).find((o) => o.pending)?.pending.actionId as string;
    expect(actionId).toBeTruthy();
    const history = await hit(ep.chatHistory, "/api/v1/chat/history");
    const runId = (history.messages as Json[]).findLast((m) => m.role === "assistant")!.metadata
      .runId as string;
    const run = await hit(ep.getChatRun, `/api/v1/chat/runs/${runId}`, undefined, { id: runId });
    expect(run.steps.flatMap((s: Json) => s.toolCalls).length).toBeGreaterThan(0);
    await hit(ep.getChatAction, `/api/v1/chat/actions/${actionId}`, undefined, { id: actionId });
    await hit(
      ep.decideChatAction,
      `/api/v1/chat/actions/${actionId}`,
      { decision: "cancel" },
      { id: actionId },
    );
    await hit(ep.chatClear, "/api/v1/chat/history");

    const saved = await saveRequest(
      getStore(),
      sid,
      {
        account: { name: "Harbor Lane Co" },
        lines: [],
        discountAsk: { kind: "percent", percent: 12 },
        nonStandardAsks: [],
        missing: ["start date"],
        evidence: { "account.name": "Harbor Lane Co", "discountAsk.percent": "12% off" },
      },
      [{ field: "startDate", reason: "no_quote" }],
    );
    const view = await hit(ep.getDealRequest, `/api/v1/dealdesk/requests/${saved.id}`, undefined, {
      id: saved.id,
    });
    const { evidence: _evidence, ...request } = view.request;
    void _evidence;
    await hit(
      ep.patchDealRequest,
      `/api/v1/dealdesk/requests/${saved.id}`,
      { rev: view.version, request: { ...request, discountAsk: { kind: "none" } } },
      { id: saved.id },
    );

    // A connected agent's hand-off, here pointing at this session's own order.
    const h = await createHandoff(getStore(), {
      sid,
      orderId: order.id,
      orderNumber: order.number,
      asks: ["Discount ask: 12% off"],
      explanation: "The customer asks for 12% off.",
      suggestedBps: 1200,
    });
    await hit(ep.getHandoff, `/api/v1/dealdesk/handoffs/${h.id}`, undefined, { id: h.id });
    await hit(ep.getHandoff, `/api/v1/dealdesk/handoffs/${h.id}?percent=5`, undefined, {
      id: h.id,
    });
    await hit(
      ep.applyHandoff,
      `/api/v1/dealdesk/handoffs/${h.id}/apply`,
      { percent: 12 },
      { id: h.id },
    );
    await hit(ep.openHandoff, `/api/v1/dealdesk/handoffs/${h.id}/open`, undefined, { id: h.id });
  });

  it("every operation is typed, and every one was called", () => {
    const ops = Object.values(spec.paths as Json).flatMap((p) =>
      Object.values(p as Json),
    ) as Json[];
    expect(ops.filter((op) => !typed.has(op.operationId)).map((op) => op.operationId)).toEqual([]);
    expect([...typed.keys()].filter((name) => !called.has(name))).toEqual([]);
  });
});
