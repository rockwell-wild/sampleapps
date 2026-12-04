import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/reports")),
  ...(await import("@/lib/api/endpoints/dashboards")),
  ...(await import("@/lib/api/endpoints/objects")),
  ...(await import("@/lib/api/endpoints/samples")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { STANDARD_REPORTS } = await import("@/lib/reports/standard");

let cookie = "";
beforeEach(async () => {
  cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
});
async function call(
  endpoint: Parameters<typeof toRoute>[0],
  method: string,
  url: string,
  body?: unknown,
  params: Record<string, string> = {},
) {
  __resetMemoryLimiter();
  const res = await toRoute(endpoint)(
    new Request(`http://localhost${url}`, {
      method,
      headers: { cookie, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  );
  return { status: res.status, body: (await res.json()) as any };
}
const load = (kind = "deals") => call(ep.loadSample, "POST", "/api/v1/samples", { kind });
const mine = () => ({
  ...STANDARD_REPORTS.std_stages!,
  name: "My stages",
  folder: "Mine",
});

describe("reports api", () => {
  it("lists standard reports, saves and edits your own, and protects the standard ones", async () => {
    const list = await call(ep.listReports, "GET", "/api/v1/reports");
    expect(list.body.data.length).toBe(Object.keys(STANDARD_REPORTS).length);
    expect(list.body.data.every((r: { standard: boolean }) => r.standard)).toBe(true);

    const made = await call(ep.createReport, "POST", "/api/v1/reports", mine());
    expect(made.status).toBe(201);
    expect(made.body.id).toMatch(/^rpt_[a-z0-9]{8}$/);
    const id = made.body.id;
    const patched = await call(
      ep.patchReport,
      "PATCH",
      `/api/v1/reports/${id}`,
      { name: "Renamed", limit: 5 },
      { id },
    );
    expect(patched.body).toMatchObject({ name: "Renamed", limit: 5 });
    expect(
      (
        await call(
          ep.patchReport,
          "PATCH",
          "/api/v1/reports/std_stages",
          { name: "x" },
          { id: "std_stages" },
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await call(ep.deleteReport, "DELETE", "/api/v1/reports/std_stages", undefined, {
          id: "std_stages",
        })
      ).status,
    ).toBe(409);
    expect(
      (await call(ep.deleteReport, "DELETE", `/api/v1/reports/${id}`, undefined, { id })).status,
    ).toBe(200);
    expect(
      (await call(ep.getReport, "GET", `/api/v1/reports/${id}`, undefined, { id })).status,
    ).toBe(404);
  });

  it("rejects a report that cannot work, saying why", async () => {
    const bad = await call(ep.createReport, "POST", "/api/v1/reports", {
      ...mine(),
      groups: [{ field: "net" }],
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error.message).toMatch(/cannot be grouped/);
    expect(
      (await call(ep.createReport, "POST", "/api/v1/reports", { ...mine(), source: "nope" }))
        .status,
    ).toBe(422);
    expect(
      (await call(ep.createReport, "POST", "/api/v1/reports", { ...mine(), extra: 1 })).status,
    ).toBe(422);
  });

  it("runs a report against the session's data, ad hoc and by id, with a drill filter", async () => {
    await load();
    const run = await call(ep.runAdHoc, "POST", "/api/v1/reports/run", { report: mine() });
    expect(run.status).toBe(200);
    const total = run.body.result.total.values[0];
    expect(total).toBeGreaterThan(0);
    const stage = run.body.result.groups[0];
    const drilled = await call(ep.runAdHoc, "POST", "/api/v1/reports/run", {
      report: mine(),
      drill: [{ field: "status", op: "eq", value: stage.key }],
    });
    expect(drilled.body.result.total.count).toBe(stage.count);
    const saved = await call(ep.runSaved, "GET", "/api/v1/reports/std_stages/run", undefined, {
      id: "std_stages",
    });
    expect(saved.body.result.total.values[0]).toBe(total);
  });

  it("reports on a custom object like any other source", async () => {
    const def = (
      await call(ep.createObject, "POST", "/api/v1/objects", {
        api: "site",
        label: "Site",
        plural: "Sites",
        description: "",
        fields: [
          { id: "kind", label: "Kind", type: "picklist", required: false, options: ["A", "B"] },
          { id: "cost", label: "Cost", type: "currency", required: false },
        ],
      })
    ).body;
    for (const [k, c] of [
      ["A", 10],
      ["A", 5],
      ["B", 1],
    ] as const)
      await call(
        ep.createObjectRecord,
        "POST",
        `/api/v1/objects/${def.id}/records`,
        { name: `S${c}`, values: { kind: k, cost: c } },
        { id: def.id },
      );
    const sources = await call(ep.reportSources, "GET", "/api/v1/reports/sources");
    const src = sources.body.data.find((s: { id: string }) => s.id === `obj:${def.id}`);
    expect(src.label).toBe("Sites");
    expect(src.options.f_kind).toEqual(["A", "B"]);
    const r = await call(ep.runAdHoc, "POST", "/api/v1/reports/run", {
      report: {
        ...mine(),
        source: `obj:${def.id}`,
        groups: [{ field: "f_kind" }],
        measures: [{ fn: "sum", field: "f_cost" }],
        filters: [],
        dateField: null,
        sort: null,
      },
    });
    expect(
      r.body.result.groups.map((g: { key: string; values: number[] }) => [g.key, g.values[0]]),
    ).toEqual([
      ["A", 1500],
      ["B", 100],
    ]);
  });
});

describe("dashboards api", () => {
  it("runs a standard dashboard in one call, and the dashboard filter narrows every component", async () => {
    await load();
    const all = await call(
      ep.runDashboard,
      "POST",
      "/api/v1/dashboards/std_sales/run",
      {},
      { id: "std_sales" },
    );
    expect(all.status).toBe(200);
    expect(all.body.components).toHaveLength(all.body.dashboard.components.length);
    expect(all.body.components.every((c: { error: string | null }) => c.error === null)).toBe(true);
    const industries: string[] = all.body.options.industry;
    expect(industries.length).toBeGreaterThan(1);
    const pipeline = (b: any) =>
      b.components.find((c: any) => c.id === "stages").result.total.count;
    const one = await call(
      ep.runDashboard,
      "POST",
      "/api/v1/dashboards/std_sales/run",
      { filters: { industry: industries[0] } },
      { id: "std_sales" },
    );
    expect(pipeline(one.body)).toBeLessThan(pipeline(all.body));
    expect(pipeline(one.body)).toBeGreaterThan(0);
    // a filter the dashboard does not offer is ignored
    const ignored = await call(
      ep.runDashboard,
      "POST",
      "/api/v1/dashboards/std_sales/run",
      { filters: { status: "Draft" } },
      { id: "std_sales" },
    );
    expect(pipeline(ignored.body)).toBe(pipeline(all.body));
  });

  it("saves your own, checks its reports exist, and shows a deleted report as an error", async () => {
    const rep = (await call(ep.createReport, "POST", "/api/v1/reports", mine())).body;
    const comp = {
      id: "c1",
      title: "Mine",
      reportId: rep.id,
      type: "bar",
      measure: 0,
      width: 2,
      goal: null,
    };
    const dash = {
      name: "Mine",
      description: "",
      filters: ["industry"],
      components: [comp],
    };
    expect(
      (
        await call(ep.createDashboard, "POST", "/api/v1/dashboards", {
          ...dash,
          components: [{ ...comp, reportId: "rpt_zzzzzzzz" }],
        })
      ).status,
    ).toBe(422);
    const made = await call(ep.createDashboard, "POST", "/api/v1/dashboards", dash);
    expect(made.status).toBe(201);
    const id = made.body.id;
    await call(ep.deleteReport, "DELETE", `/api/v1/reports/${rep.id}`, undefined, { id: rep.id });
    const run = await call(ep.runDashboard, "POST", `/api/v1/dashboards/${id}/run`, {}, { id });
    expect(run.body.components[0].error).toMatch(/deleted/);
    expect(
      (
        await call(
          ep.patchDashboard,
          "PATCH",
          "/api/v1/dashboards/std_sales",
          { name: "x" },
          { id: "std_sales" },
        )
      ).status,
    ).toBe(409);
    const list = await call(ep.listDashboards, "GET", "/api/v1/dashboards");
    expect(list.body.data.map((d: { id: string }) => d.id)).toContain(id);
  });
});
