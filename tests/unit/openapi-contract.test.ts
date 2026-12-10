import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

/**
 * Contract test: real handlers, called through the same route adapter the app mounts, must answer
 * with bodies that `public/openapi.json` (the published file, not the zod schemas behind it)
 * describes. Every operation the document types is called at least once. Together with
 * `API_CHECK_RESPONSES=1` (every success body any test produces is checked against its schema) and
 * the up-to-date check in `openapi.test.ts`, the document cannot drift from what the API returns.
 */

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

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
};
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
  if (!ref?.startsWith("#/components/schemas/") || ref.endsWith("/Page")) return null;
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
    await hit(
      ep.decideOrderApproval,
      `/api/v1/orders/${id}/approval`,
      { action: "request" },
      { id },
    );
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

  it("every operation the document types was called", () => {
    expect([...typed.keys()].filter((name) => !called.has(name))).toEqual([]);
  });
});
