import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  allMatch,
  describeFlow,
  fillTokens,
  matches,
  resolveDue,
  type Flow,
} from "@/lib/obligations/flows";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/obligations")),
  ...(await import("@/lib/api/endpoints/flows")),
  ...(await import("@/lib/api/endpoints/webhooks")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

describe("flow conditions", () => {
  const facts = { "a.n": 24, "a.s": "Master", "a.none": null };
  it("compares text case-insensitively and numbers numerically", () => {
    expect(matches({ field: "a.s", op: "eq", value: "master" }, facts)).toBe(true);
    expect(matches({ field: "a.s", op: "neq", value: "amendment" }, facts)).toBe(true);
    expect(matches({ field: "a.n", op: "gte", value: "24" }, facts)).toBe(true);
    expect(matches({ field: "a.n", op: "gt", value: "24" }, facts)).toBe(false);
    expect(matches({ field: "a.n", op: "lt", value: "abc" }, facts)).toBe(false);
    expect(matches({ field: "a.s", op: "contains", value: "AST" }, facts)).toBe(true);
  });
  it("treats a missing fact as not equal to anything", () => {
    expect(matches({ field: "a.none", op: "eq", value: "x" }, facts)).toBe(false);
    expect(matches({ field: "a.none", op: "neq", value: "x" }, facts)).toBe(true);
    expect(matches({ field: "nope", op: "eq", value: "x" }, facts)).toBe(false);
  });
  it("requires every condition, and none always matches", () => {
    expect(allMatch([], facts)).toBe(true);
    expect(
      allMatch(
        [
          { field: "a.n", op: "gte", value: "12" },
          { field: "a.s", op: "eq", value: "x" },
        ],
        facts,
      ),
    ).toBe(false);
  });
});

describe("flow helpers", () => {
  it("fills known tokens and leaves unknown ones", () => {
    expect(fillTokens("Kick off {contract} {x}", { contract: "CTR-1" })).toBe("Kick off CTR-1 {x}");
  });
  it("resolves due dates from today or the term end", () => {
    const a = {
      type: "create_obligation",
      title: "t",
      obType: "renewal",
      owner: "Legal",
      priority: "normal",
      dueOffsetDays: -90,
      dueFrom: "term_end",
    } as const;
    expect(resolveDue(a, "2026-01-01", "2027-01-01")).toBe("2026-10-03");
    expect(resolveDue(a, "2026-01-01", null)).toBeNull();
    expect(resolveDue({ ...a, dueFrom: "today", dueOffsetDays: 14 }, "2026-12-28", null)).toBe(
      "2027-01-11",
    );
  });
  it("describes a flow as a sentence", () => {
    const f: Pick<Flow, "event" | "toStatus" | "conditions" | "actions"> = {
      event: "obligation_overdue",
      toStatus: null,
      conditions: [{ field: "obligation.priority", op: "eq", value: "high" }],
      actions: [{ type: "set_owner", owner: "Deal desk" }],
    };
    expect(describeFlow(f)).toBe(
      "When an obligation becomes overdue, and priority is high: assign it to Deal desk.",
    );
  });
});

describe("flows through the API", () => {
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
  const flowBody = (over: object) => ({
    name: "Test flow",
    event: "obligation_created",
    conditions: [],
    actions: [{ type: "set_priority", priority: "high" }],
    ...over,
  });

  it("rejects a flow that cannot work", async () => {
    const wrongField = await call(
      ep.createFlow,
      "POST",
      "/api/v1/flows",
      flowBody({ conditions: [{ field: "contract.kind", op: "eq", value: "master" }] }),
    );
    expect(wrongField.status).toBe(422);
    const noTarget = await call(
      ep.createFlow,
      "POST",
      "/api/v1/flows",
      flowBody({ event: "contract_signed" }),
    );
    expect(noTarget.status).toBe(422);
  });

  it("routes a new obligation through matching flows only", async () => {
    await call(
      ep.createFlow,
      "POST",
      "/api/v1/flows",
      flowBody({
        conditions: [{ field: "obligation.type", op: "eq", value: "compliance" }],
        actions: [
          { type: "set_owner", owner: "Legal" },
          { type: "set_priority", priority: "high" },
        ],
      }),
    );
    const hit = await call(ep.createObligationEndpoint, "POST", "/api/v1/obligations", {
      title: "SOC 2",
      type: "compliance",
    });
    expect(hit.body.owner).toBe("Legal");
    expect(hit.body.priority).toBe("high");
    const miss = await call(ep.createObligationEndpoint, "POST", "/api/v1/obligations", {
      title: "Report",
      type: "reporting",
    });
    expect(miss.body.owner).toBe("Account manager");
    const log = await call(ep.listFlows, "GET", "/api/v1/flows");
    expect(log.body.log).toHaveLength(1);
    expect(log.body.log[0].subject).toBe(hit.body.number);
  });

  it("chains flows on a status change and stops runaway loops", async () => {
    await call(
      ep.createFlow,
      "POST",
      "/api/v1/flows",
      flowBody({
        name: "Follow up",
        event: "obligation_status_changed",
        toStatus: "done",
        actions: [
          {
            type: "create_obligation",
            title: "Follow up on {obligation}",
            obType: "other",
            owner: "Finance",
            priority: "normal",
            dueOffsetDays: 3,
            dueFrom: "today",
          },
        ],
      }),
    );
    const o = await call(ep.createObligationEndpoint, "POST", "/api/v1/obligations", {
      title: "Ship it",
    });
    await call(
      ep.patchObligation,
      "PATCH",
      `/api/v1/obligations/${o.body.id}`,
      { status: "done" },
      {
        id: o.body.id,
      },
    );
    const list = await call(ep.listObligations, "GET", "/api/v1/obligations");
    const titles = list.body.data.map((x: { title: string }) => x.title);
    expect(titles).toContain(`Follow up on ${o.body.number}`);

    // a flow that creates what triggers it must stop at the depth limit
    await call(
      ep.createFlow,
      "POST",
      "/api/v1/flows",
      flowBody({
        name: "Loop",
        actions: [
          {
            type: "create_obligation",
            title: "Again",
            obType: "other",
            owner: "Legal",
            priority: "low",
            dueOffsetDays: 1,
            dueFrom: "today",
          },
        ],
      }),
    );
    await call(ep.createObligationEndpoint, "POST", "/api/v1/obligations", { title: "Seed" });
    const after = await call(ep.listObligations, "GET", "/api/v1/obligations");
    expect(after.body.data.length).toBeLessThan(20);
  });

  it("fires overdue flows once per obligation and due date", async () => {
    await call(
      ep.createFlow,
      "POST",
      "/api/v1/flows",
      flowBody({
        event: "obligation_overdue",
        actions: [{ type: "create_task", title: "Chase {obligation}", dueOffsetDays: 1 }],
      }),
    );
    await call(ep.createObligationEndpoint, "POST", "/api/v1/obligations", {
      title: "Late",
      dueDate: "2020-01-01",
    });
    await call(ep.listObligations, "GET", "/api/v1/obligations");
    await call(ep.listObligations, "GET", "/api/v1/obligations");
    const log = await call(ep.listFlows, "GET", "/api/v1/flows");
    expect(
      log.body.log.filter((e: { event: string }) => e.event === "obligation_overdue"),
    ).toHaveLength(1);
  });

  it("a webhook action posts a signed event to the demo inbox, and refuses unlisted URLs", async () => {
    const ok = await call(
      ep.createFlow,
      "POST",
      "/api/v1/flows",
      flowBody({ name: "Hook", actions: [{ type: "webhook", url: null }] }),
    );
    expect(ok.status).toBe(201);
    const bad = await call(
      ep.createFlow,
      "POST",
      "/api/v1/flows",
      flowBody({ actions: [{ type: "webhook", url: "https://internal.example.com/x" }] }),
    );
    expect(bad.status).toBe(422);
    const http = await call(
      ep.createFlow,
      "POST",
      "/api/v1/flows",
      flowBody({ actions: [{ type: "webhook", url: "http://169.254.169.254/latest" }] }),
    );
    expect(http.status).toBe(422);
    const o = await call(ep.createObligationEndpoint, "POST", "/api/v1/obligations", {
      title: "Notify me",
    });
    const hooks = await call(ep.listWebhooks, "GET", "/api/v1/webhooks");
    expect(hooks.body.data).toHaveLength(1);
    const d = hooks.body.data[0];
    expect(d.target).toBe("Demo inbox");
    const payload = JSON.parse(d.body);
    expect(payload.type).toBe("obligation_created");
    expect(payload.data.obligation.number).toBe(o.body.number);
    expect(d.signature).toMatch(/^[0-9a-f]{64}$/);
    const { signPayload } = await import("@/lib/obligations/webhooks");
    expect(await signPayload(d.timestamp, d.body)).toBe(d.signature);
    expect(await signPayload(d.timestamp, d.body + " ")).not.toBe(d.signature);
  });

  it("tracks field history on obligations, attributing flow changes to the flow", async () => {
    await call(
      ep.createFlow,
      "POST",
      "/api/v1/flows",
      flowBody({
        conditions: [{ field: "obligation.type", op: "eq", value: "compliance" }],
        actions: [{ type: "set_owner", owner: "Legal" }],
      }),
    );
    const o = await call(ep.createObligationEndpoint, "POST", "/api/v1/obligations", {
      title: "Audit",
      type: "compliance",
    });
    await call(
      ep.patchObligation,
      "PATCH",
      `/api/v1/obligations/${o.body.id}`,
      { status: "blocked", dueDate: "2031-01-01" },
      { id: o.body.id },
    );
    const list = await call(ep.listObligations, "GET", "/api/v1/obligations");
    const h = list.body.data[0].history as Array<{ field: string; by: string; to: string }>;
    expect(h.find((x) => x.field === "Owner")).toMatchObject({ by: "Flow", to: "Legal" });
    expect(h.find((x) => x.field === "Status")).toMatchObject({ by: "You", to: "Blocked" });
    expect(h.find((x) => x.field === "Due date")?.to).toBe("2031-01-01");
  });

  it("starter flows are added once and can be restored", async () => {
    const first = await call(ep.restoreStarterFlows, "POST", "/api/v1/flows/starter");
    expect(first.body.added).toBeGreaterThan(0);
    const again = await call(ep.restoreStarterFlows, "POST", "/api/v1/flows/starter");
    expect(again.body.added).toBe(0);
  });
});
