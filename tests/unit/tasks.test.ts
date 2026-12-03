import { beforeEach, describe, expect, it, vi } from "vitest";
import { deriveTasks } from "@/lib/tasks/derive";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

describe("deriveTasks", () => {
  const base = { orders: [], contracts: [], assets: [], amendments: [], today: "2026-12-03" };
  const ids = (i: Parameters<typeof deriveTasks>[0]) =>
    deriveTasks(i).map((t) => t.id.split(":").slice(0, 2).join(":"));

  it("asks for the next step of each order and contract", () => {
    const out = ids({
      ...base,
      orders: [
        { id: "ord_aaaaaaaa", number: "ORD-1", status: "draft", lines: [] },
        { id: "ord_bbbbbbbb", number: "ORD-2", status: "draft", lines: [{} as never] },
        { id: "ord_cccccccc", number: "ORD-3", status: "active", lines: [{} as never] },
      ],
      contracts: [
        {
          id: "ctr_aaaaaaaa",
          number: "CTR-1",
          status: "draft",
          kind: "master",
          orderId: "ord_x",
          reviewers: [],
        },
        {
          id: "ctr_bbbbbbbb",
          number: "CTR-2",
          status: "in_review",
          kind: "master",
          orderId: "ord_y",
          reviewers: [],
        },
        {
          id: "ctr_cccccccc",
          number: "CTR-3",
          status: "approved",
          kind: "master",
          orderId: "ord_z",
          reviewers: [],
        },
        {
          id: "ctr_dddddddd",
          number: "CTR-4",
          status: "active",
          kind: "master",
          orderId: "ord_w",
          reviewers: [],
        },
        {
          id: "ctr_eeeeeeee",
          number: "CTR-5",
          status: "draft",
          kind: "amendment",
          orderId: "ord_w",
          reviewers: [],
        },
      ],
    });
    expect(out.sort()).toEqual(
      [
        "auto:approve",
        "auto:empty-order",
        "auto:no-contract",
        "auto:send-review",
        "auto:sign",
      ].sort(),
    );
  });

  it("an order that already has a contract does not ask for one, and reviewers waiting are noted", () => {
    const t = deriveTasks({
      ...base,
      orders: [{ id: "ord_aaaaaaaa", number: "ORD-1", status: "draft", lines: [{} as never] }],
      contracts: [
        {
          id: "ctr_aaaaaaaa",
          number: "CTR-1",
          status: "in_review",
          kind: "master",
          orderId: "ord_aaaaaaaa",
          reviewers: [{ status: "invited" }, { status: "approved" }] as never,
        },
      ],
    });
    expect(t.map((x) => x.id.split(":")[1])).toEqual(["approve"]);
    expect(t[0]!.note).toContain("1 invited reviewer has not approved");
  });

  it("flags renewals inside 90 days, including overdue ones, but not later or removed ones", () => {
    const a = (id: string, termEnd: string | null, status: "active" | "removed" = "active") =>
      ({ id, number: id.toUpperCase(), productName: "Seats", status, termEnd }) as never;
    const t = deriveTasks({
      ...base,
      assets: [
        a("ast_00000001", "2027-02-20"),
        a("ast_00000002", "2027-03-05"),
        a("ast_00000003", "2026-11-01"),
        a("ast_00000004", null),
        a("ast_00000005", "2026-12-20", "removed"),
      ],
    });
    expect(t.map((x) => x.id).sort()).toEqual([
      "auto:renewal:ast_00000001",
      "auto:renewal:ast_00000003",
    ]);
    expect(t.find((x) => x.id.endsWith("00000001"))!.dueDate).toBe("2027-02-20");
  });

  it("a draft amendment is a task, an applied one is not", () => {
    const t = deriveTasks({
      ...base,
      amendments: [
        { id: "amd_aaaaaaaa", number: "AMD-1", status: "draft" },
        { id: "amd_bbbbbbbb", number: "AMD-2", status: "active" },
      ],
    });
    expect(t.map((x) => x.title)).toEqual(["Finish AMD-1"]);
  });
});

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/tasks")),
  ...(await import("@/lib/api/endpoints/bin")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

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
const list = async () => (await call(ep.listTasks, "GET", "/api/v1/tasks")).body.data as any[];

describe("tasks API", () => {
  it("create, complete, reopen, edit and delete a manual task", async () => {
    const c = await call(ep.createTask, "POST", "/api/v1/tasks", {
      title: "  Call the customer  ",
      dueDate: "2026-12-10",
    });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({
      source: "manual",
      title: "Call the customer",
      status: "open",
      dueDate: "2026-12-10",
    });
    const id = c.body.id as string;

    const done = await call(
      ep.patchTask,
      "PATCH",
      `/api/v1/tasks/${id}`,
      { status: "done" },
      { id },
    );
    expect(done.body.status).toBe("done");
    const reopened = await call(
      ep.patchTask,
      "PATCH",
      `/api/v1/tasks/${id}`,
      { status: "open", title: "Call Pat", dueDate: null },
      { id },
    );
    expect(reopened.body).toMatchObject({ status: "open", title: "Call Pat", dueDate: null });

    expect(
      (await call(ep.deleteTask, "DELETE", `/api/v1/tasks/${id}`, undefined, { id })).status,
    ).toBe(200);
    expect((await list()).filter((t) => t.source === "manual")).toHaveLength(0);
    expect(
      (await call(ep.patchTask, "PATCH", `/api/v1/tasks/${id}`, { title: "x" }, { id })).status,
    ).toBe(404);
  });

  it("validates input strictly", async () => {
    for (const body of [
      {},
      { title: "" },
      { title: "x".repeat(121) },
      { title: "ok", dueDate: "2026-13-45" },
      { title: "ok", dueDate: "tomorrow" },
      { title: "ok", extra: 1 },
      { title: "ok", link: { kind: "order", id: "nope" } },
    ]) {
      expect(
        (await call(ep.createTask, "POST", "/api/v1/tasks", body)).status,
        JSON.stringify(body),
      ).toBe(422);
    }
    const p = await call(ep.createTask, "POST", "/api/v1/tasks", { title: "ok" });
    expect(
      (await call(ep.patchTask, "PATCH", `/api/v1/tasks/${p.body.id}`, {}, { id: p.body.id }))
        .status,
    ).toBe(422);
  });

  it("a task can link to a record, and the link disappears with the record", async () => {
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    const bad = await call(ep.createTask, "POST", "/api/v1/tasks", {
      title: "x",
      link: { kind: "order", id: "ord_zzzzzzzz" },
    });
    expect(bad.status).toBe(422);
    const t = await call(ep.createTask, "POST", "/api/v1/tasks", {
      title: "Follow up",
      link: { kind: "order", id: o.id },
    });
    expect(t.body.link).toMatchObject({
      kind: "order",
      id: o.id,
      label: o.number,
      href: `/quote-to-cash/orders/${o.id}`,
    });
    await call(ep.deleteOrderEndpoint, "DELETE", `/api/v1/orders/${o.id}`, undefined, { id: o.id });
    expect((await list()).find((x) => x.id === t.body.id).link).toBeNull();
  });

  it("derived tasks follow the records and are listed with manual ones", async () => {
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    await call(ep.createTask, "POST", "/api/v1/tasks", { title: "Mine" });
    let all = await list();
    expect(all.find((t) => t.id === `auto:empty-order:${o.id}`)).toMatchObject({
      source: "auto",
      title: `Add products to ${o.number}`,
    });
    await call(
      ep.addOrderLine,
      "POST",
      `/api/v1/orders/${o.id}/lines`,
      { productId: "marlowe-care", qty: 250, termMonths: 12 },
      { id: o.id },
    );
    all = await list();
    expect(all.find((t) => t.id === `auto:empty-order:${o.id}`)).toBeUndefined();
    expect(all.find((t) => t.id === `auto:no-contract:${o.id}`)).toBeDefined();
    expect(all.filter((t) => t.source === "manual")).toHaveLength(1);
  });

  it("is capped at 100 manual tasks", async () => {
    for (let i = 0; i < 100; i++)
      await call(ep.createTask, "POST", "/api/v1/tasks", { title: `t${i}` });
    expect((await call(ep.createTask, "POST", "/api/v1/tasks", { title: "one more" })).status).toBe(
      409,
    );
  });
});
