import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/objects")),
  ...(await import("@/lib/api/endpoints/flows")),
  ...(await import("@/lib/api/endpoints/tasks")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

let cookie = "";
beforeEach(async () => {
  __resetMemoryLimiter();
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

async function setup() {
  const def = (
    await call(ep.createObject, "POST", "/api/v1/objects", {
      api: "visit",
      label: "Visit",
      plural: "Visits",
      description: "",
      fields: [
        {
          id: "outcome",
          label: "Outcome",
          type: "picklist",
          required: false,
          options: ["Won", "Lost", "Reviewed"],
        },
        { id: "hours", label: "Hours", type: "number", required: false },
      ],
    })
  ).body;
  return def;
}
const flowBody = (def: any, over: object = {}) => ({
  name: "Review won visits",
  event: "record_created",
  objectId: def.id,
  conditions: [{ field: "record.outcome", op: "eq", value: "Won" }],
  actions: [
    { type: "create_task", title: "Follow up {record}", dueOffsetDays: 2 },
    { type: "set_field", field: "outcome", value: "Reviewed" },
  ],
  ...over,
});
const createRecord = (def: any, name: string, values: object) =>
  call(
    ep.createObjectRecord,
    "POST",
    `/api/v1/objects/${def.id}/records`,
    { name, values },
    { id: def.id },
  );

describe("record workflows", () => {
  it("fires on a matching record, creates a task, sets a field, and logs the run", async () => {
    const def = await setup();
    expect((await call(ep.createFlow, "POST", "/api/v1/flows", flowBody(def))).status).toBe(201);

    const lost = await createRecord(def, "Visit B", { outcome: "Lost" });
    expect(lost.body.values.outcome).toBe("Lost");
    const won = await createRecord(def, "Visit A", { outcome: "Won", hours: 3 });
    // The flow changed the field after creation, and the response says so.
    expect(won.body.values.outcome).toBe("Reviewed");

    const tasks = (await call(ep.listTasks, "GET", "/api/v1/tasks")).body.data as any[];
    expect(tasks.filter((t) => t.title === "Follow up Visit A")).toHaveLength(1);
    expect(tasks.some((t) => t.title === "Follow up Visit B")).toBe(false);

    const log = (await call(ep.listFlows, "GET", "/api/v1/flows")).body.log as any[];
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ event: "record_created", subject: "Visit A" });
    expect(log[0].results.join(" ")).toContain("set Outcome to Reviewed");
  });

  it("fires on update, and does not loop when an action re-triggers it", async () => {
    const def = await setup();
    await call(ep.createFlow, "POST", "/api/v1/flows", {
      name: "Mark hours",
      event: "record_updated",
      objectId: def.id,
      conditions: [{ field: "record.hours", op: "gt", value: "5" }],
      actions: [{ type: "set_field", field: "outcome", value: "Reviewed" }],
    });
    const rec = (await createRecord(def, "V", { outcome: "Won", hours: 1 })).body;
    const upd = await call(
      ep.patchObjectRecord,
      "PATCH",
      `/api/v1/records/${rec.id}`,
      { values: { hours: 9 } },
      { id: rec.id },
    );
    expect(upd.body.values.outcome).toBe("Reviewed");
    const log = (await call(ep.listFlows, "GET", "/api/v1/flows")).body.log as any[];
    // Setting the field re-triggers the flow once more, where it changes nothing: bounded, not endless.
    expect(log.length).toBeLessThanOrEqual(4);
  });

  it("rejects flows that do not make sense", async () => {
    const def = await setup();
    const post = (b: object) => call(ep.createFlow, "POST", "/api/v1/flows", b);
    expect((await post(flowBody(def, { objectId: null }))).status).toBe(422);
    expect(
      (await post(flowBody(def, { conditions: [{ field: "record.nope", op: "eq", value: "x" }] })))
        .status,
    ).toBe(422);
    expect(
      (await post(flowBody(def, { actions: [{ type: "set_field", field: "nope", value: "x" }] })))
        .status,
    ).toBe(422);
    expect(
      (
        await post(
          flowBody(def, { actions: [{ type: "set_field", field: "outcome", value: "Maybe" }] }),
        )
      ).status,
    ).toBe(422);
    const contract = {
      name: "x",
      event: "contract_signed",
      objectId: null,
      conditions: [],
      actions: [{ type: "set_field", field: "outcome", value: "Won" }],
    };
    expect((await post(contract)).status).toBe(422);
    expect(
      (
        await post({
          ...contract,
          objectId: def.id,
          actions: [{ type: "create_task", title: "t", dueOffsetDays: 1 }],
        })
      ).status,
    ).toBe(422);
  });

  it("deleting the object deletes the workflows built on it", async () => {
    const def = await setup();
    await call(ep.createFlow, "POST", "/api/v1/flows", flowBody(def));
    await call(ep.deleteObject, "DELETE", `/api/v1/objects/${def.id}`, undefined, { id: def.id });
    const flows = (await call(ep.listFlows, "GET", "/api/v1/flows")).body.data as any[];
    expect(flows.some((f) => f.objectId === def.id)).toBe(false);
  });
});
