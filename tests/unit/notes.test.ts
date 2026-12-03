import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/notes")),
  ...(await import("@/lib/api/endpoints/activity")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

describe("notes and activity", () => {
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
  async function seed() {
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    return { a, o };
  }

  it("adds, lists and deletes notes on a record, and shows them in the timeline", async () => {
    const { o } = await seed();
    const made = await call(ep.createNote, "POST", "/api/v1/notes", {
      kind: "order",
      id: o.id,
      body: "  Waiting on legal  ",
    });
    expect(made.status).toBe(201);
    expect(made.body.body).toBe("Waiting on legal");

    const list = await call(ep.listNotes, "GET", `/api/v1/notes?kind=order&id=${o.id}`);
    expect(list.body.data).toHaveLength(1);

    const act = await call(ep.activityEndpoint, "GET", `/api/v1/activity?kind=order&id=${o.id}`);
    const types = act.body.data.map((e: any) => e.type);
    expect(types).toContain("created");
    expect(act.body.data.find((e: any) => e.type === "note").detail).toBe("Waiting on legal");

    const del = await call(ep.deleteNote, "DELETE", `/api/v1/notes/${made.body.id}`, undefined, {
      id: made.body.id,
    });
    expect(del.status).toBe(200);
    const after = await call(ep.listNotes, "GET", `/api/v1/notes?kind=order&id=${o.id}`);
    expect(after.body.data).toHaveLength(0);
  });

  it("validates input and refuses missing or deleted parents", async () => {
    const { o } = await seed();
    const bad = (b: unknown) => call(ep.createNote, "POST", "/api/v1/notes", b);
    expect((await bad({ kind: "order", id: o.id, body: "   " })).status).toBe(422);
    expect((await bad({ kind: "order", id: o.id, body: "x".repeat(1001) })).status).toBe(422);
    expect((await bad({ kind: "bogus", id: o.id, body: "hi" })).status).toBe(422);
    expect((await bad({ kind: "order", id: "ord_zzzzzzzz", body: "hi" })).status).toBe(404);
    expect((await call(ep.activityEndpoint, "GET", "/api/v1/activity?kind=order")).status).toBe(
      422,
    );
  });

  it("does not leak notes across sessions", async () => {
    const { o } = await seed();
    await call(ep.createNote, "POST", "/api/v1/notes", {
      kind: "order",
      id: o.id,
      body: "private",
    });
    cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
    expect((await call(ep.listNotes, "GET", `/api/v1/notes?kind=order&id=${o.id}`)).status).toBe(
      404,
    );
  });

  it("caps notes per record", async () => {
    const { o } = await seed();
    for (let i = 0; i < 30; i++)
      expect(
        (
          await call(ep.createNote, "POST", "/api/v1/notes", {
            kind: "order",
            id: o.id,
            body: `n${i}`,
          })
        ).status,
      ).toBe(201);
    expect(
      (
        await call(ep.createNote, "POST", "/api/v1/notes", {
          kind: "order",
          id: o.id,
          body: "one more",
        })
      ).status,
    ).toBe(409);
  });

  it("lists orders on an account's timeline", async () => {
    const { a, o } = await seed();
    const act = await call(ep.activityEndpoint, "GET", `/api/v1/activity?kind=account&id=${a.id}`);
    expect(act.body.data.some((e: any) => e.title.includes(o.number))).toBe(true);
  });
});
