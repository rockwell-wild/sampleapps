import { beforeEach, describe, expect, it, vi } from "vitest";
import { reminderEmail } from "@/lib/tasks/reminder";
import { ROSTER } from "@/lib/tasks/roster";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
vi.stubEnv("DEMO_PRELOAD", "1");

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/tasks")),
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
const create = (body: object) => call(ep.createTask, "POST", "/api/v1/tasks", body);
const patch = (id: string, body: object) =>
  call(ep.patchTask, "PATCH", `/api/v1/tasks/${id}`, body, { id });
const remind = (id: string, body: object = {}) =>
  call(ep.remindTask, "POST", `/api/v1/tasks/${id}/remind`, body, { id });

describe("roster", () => {
  it("is fictional: every address is under .example", () => {
    for (const r of ROSTER) expect(r.email).toMatch(/@[a-z]+\.example$/);
  });
});

describe("assigning tasks", () => {
  it("assigns on create, reassigns, unassigns, and logs each change", async () => {
    const c = await create({ title: "Chase the PO", assignee: "Priya Raman" });
    expect(c.status).toBe(201);
    expect(c.body.assignee).toEqual({
      name: "Priya Raman",
      role: "Finance",
      email: "priya.raman@fernvale.example",
    });
    expect(c.body.events.map((e: any) => e.title)).toEqual(["Assigned to Priya Raman"]);

    const id = c.body.id as string;
    const re = await patch(id, { assignee: "Elena Voss" });
    expect(re.body.assignee.name).toBe("Elena Voss");
    expect(re.body.events.at(-1)).toMatchObject({ type: "assigned", detail: "Was Priya Raman" });

    const same = await patch(id, { assignee: "Elena Voss" });
    expect(same.body.events).toHaveLength(2); // no change, no event

    const none = await patch(id, { assignee: null });
    expect(none.body.assignee).toBeNull();
    expect(none.body.events.at(-1).title).toBe("Unassigned");
  });

  it("refuses people who are not on the roster", async () => {
    expect((await create({ title: "x", assignee: "Someone Real" })).status).toBe(422);
    const id = (await create({ title: "x" })).body.id;
    expect((await patch(id, { assignee: "Someone Real" })).status).toBe(422);
    expect((await patch(id, { assignee: "priya raman" })).status).toBe(422);
  });

  it("exposes the customer account of the linked record", async () => {
    const accounts = (await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data as any[];
    const order = (
      await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: accounts[0].id })
    ).body;
    const t = await create({ title: "Follow up", link: { kind: "order", id: order.id } });
    expect(t.body.accountId).toBe(accounts[0].id);
    const onAccount = await create({
      title: "Call",
      link: { kind: "account", id: accounts[0].id },
    });
    expect(onAccount.body.accountId).toBe(accounts[0].id);
    expect((await create({ title: "Loose" })).body.accountId).toBeNull();
  });
});

describe("reminders", () => {
  it("composes, logs and returns a simulated email", async () => {
    const id = (await create({ title: "Send W-9", dueDate: "2026-12-20", assignee: "Priya Raman" }))
      .body.id;
    const r = await remind(id, { message: "Customer is waiting." });
    expect(r.status).toBe(200);
    expect(r.body.simulated).toBe(true);
    expect(r.body.email).toEqual(
      reminderEmail(
        { title: "Send W-9", dueDate: "2026-12-20" },
        { name: "Priya Raman", email: "priya.raman@fernvale.example" },
        "Customer is waiting.",
      ),
    );
    expect(r.body.email.to).toContain("@fernvale.example");
    expect(r.body.task.events.at(-1)).toMatchObject({
      type: "reminded",
      title: "Reminder to Priya Raman",
      detail: "Customer is waiting.",
    });
  });

  it("needs an assignee and an open task, and has a cap", async () => {
    const loose = (await create({ title: "No owner" })).body.id;
    const a = await remind(loose);
    expect(a.status).toBe(409);
    expect(a.body.error.code).toBe("no_assignee");

    const id = (await create({ title: "Capped", assignee: "Aiko Sato" })).body.id;
    await patch(id, { status: "done" });
    expect((await remind(id)).body.error.code).toBe("task_done");
    await patch(id, { status: "open" });
    for (let i = 0; i < 10; i++) expect((await remind(id)).status).toBe(200);
    const over = await remind(id);
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe("limit_reached");
  });

  it("validates the message and unknown tasks", async () => {
    const id = (await create({ title: "x", assignee: "Aiko Sato" })).body.id;
    expect((await remind(id, { message: "y".repeat(301) })).status).toBe(422);
    expect((await remind(id, { extra: 1 })).status).toBe(422);
    expect((await remind("tsk_00000000")).status).toBe(404);
  });

  it("keeps working for tasks stored before assignees existed", async () => {
    const id = (await create({ title: "Old" })).body.id;
    const list = (await call(ep.listTasks, "GET", "/api/v1/tasks")).body.data as any[];
    const t = list.find((x) => x.id === id);
    expect(t.assignee).toBeNull();
    expect(t.events).toEqual([]);
  });
});
