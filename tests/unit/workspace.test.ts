import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
vi.stubEnv("DEMO_PRELOAD", "0");

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/workspace")),
  ...(await import("@/lib/api/endpoints/access")),
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/session")),
  ...(await import("@/lib/api/endpoints/export")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

interface Device {
  sidCookie: string;
  did: string;
}
let a: Device;
let b: Device;
beforeEach(async () => {
  const sid = newSessionId();
  a = { sidCookie: `sid=${await signSessionId(sid, "s".repeat(40))}`, did: newSessionId() };
  b = {
    sidCookie: `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`,
    did: newSessionId(),
  };
});

async function call(
  d: Device,
  endpoint: Parameters<typeof toRoute>[0],
  method: string,
  url: string,
  body?: unknown,
) {
  __resetMemoryLimiter();
  const res = await toRoute(endpoint)(
    new Request(`http://localhost${url}`, {
      method,
      headers: { cookie: `${d.sidCookie}; did=${d.did}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );
  return { status: res.status, body: (await res.json()) as any, headers: res.headers };
}

/** A shares and B joins; afterwards B holds A's workspace cookie. */
async function shareAndJoin() {
  const shared = await call(a, ep.workspaceShare, "POST", "/api/v1/workspace/share");
  expect(shared.status).toBe(200);
  const joined = await call(b, ep.workspaceJoin, "POST", "/api/v1/workspace/join", {
    code: shared.body.code,
  });
  expect(joined.status).toBe(200);
  const set = joined.headers.get("set-cookie") ?? "";
  expect(set).toMatch(/^sid=/);
  expect(set).toContain("HttpOnly");
  b.sidCookie = set.split(";")[0]!;
  return shared.body.code as string;
}

describe("shared workspace", () => {
  it("is not shared until someone shares it", async () => {
    const s = await call(a, ep.workspaceStatus, "GET", "/api/v1/workspace");
    expect(s.body).toEqual({ shared: false, rev: "", peers: [] });
  });

  it("a code is single use and a wrong or malformed code is refused", async () => {
    const code = await shareAndJoin();
    const again = await call(b, ep.workspaceJoin, "POST", "/api/v1/workspace/join", { code });
    expect(again.status).toBe(404);
    const wrong = await call(b, ep.workspaceJoin, "POST", "/api/v1/workspace/join", {
      code: "ZZZZZZ",
    });
    expect(wrong.status).toBe(404);
    const bad = await call(b, ep.workspaceJoin, "POST", "/api/v1/workspace/join", { code: "abc" });
    expect(bad.status).toBe(422);
  });

  it("the joined device sees what the first one created", async () => {
    await shareAndJoin();
    const made = await call(a, ep.createAccount, "POST", "/api/v1/accounts", {});
    expect(made.status).toBe(201);
    const list = await call(b, ep.listAccounts, "GET", "/api/v1/accounts");
    expect(list.body.data.map((x: { id: string }) => x.id)).toContain(made.body.id);
  });

  it("Run as is per device on one workspace", async () => {
    await shareAndJoin();
    await call(b, ep.putAccess, "PUT", "/api/v1/access", { user: "u_rep1", sets: [] });
    const onB = await call(b, ep.getAccess, "GET", "/api/v1/access");
    const onA = await call(a, ep.getAccess, "GET", "/api/v1/access");
    expect(onB.body.user).toBe("u_rep1");
    expect(onA.body.user).toBe("u_admin");
    // B is a rep, A is still an administrator: B cannot export, A can.
    expect((await call(b, ep.exportEndpoint, "GET", "/api/v1/export")).status).toBe(403);
    expect((await call(a, ep.exportEndpoint, "GET", "/api/v1/export")).status).toBe(200);
  });

  it("a device refreshes on other devices' writes, never its own", async () => {
    await shareAndJoin();
    // both are present
    await call(a, ep.workspaceStatus, "GET", "/api/v1/workspace");
    const b0 = await call(b, ep.workspaceStatus, "GET", "/api/v1/workspace");
    expect(b0.body.shared).toBe(true);
    expect(b0.body.peers.map((p: { name: string }) => p.name)).toEqual(["Jordan Reyes"]);

    await call(a, ep.createAccount, "POST", "/api/v1/accounts", {});
    const a1 = await call(a, ep.workspaceStatus, "GET", "/api/v1/workspace");
    const b1 = await call(b, ep.workspaceStatus, "GET", "/api/v1/workspace");
    expect(b1.body.rev).not.toBe(b0.body.rev);
    // A's own write did not change what A watches (B has not written)
    expect(a1.body.rev).toBe("");

    // B writes, now A sees a change
    await call(b, ep.createAccount, "POST", "/api/v1/accounts", {});
    const a2 = await call(a, ep.workspaceStatus, "GET", "/api/v1/workspace");
    expect(a2.body.rev).not.toBe("");
  });

  it("Reset to blank keeps the workspace shared and tells the others", async () => {
    await shareAndJoin();
    const before = await call(b, ep.workspaceStatus, "GET", "/api/v1/workspace");
    await call(a, ep.resetSession, "POST", "/api/v1/session/reset");
    const after = await call(b, ep.workspaceStatus, "GET", "/api/v1/workspace");
    expect(after.body.shared).toBe(true);
    expect(after.body.rev).not.toBe(before.body.rev);
  });

  it("leaving moves a device to a workspace of its own", async () => {
    await shareAndJoin();
    const left = await call(b, ep.workspaceLeave, "POST", "/api/v1/workspace/leave");
    expect(left.headers.get("set-cookie")).toMatch(/^sid=/);
    expect(left.headers.get("set-cookie")!.split(";")[0]).not.toBe(b.sidCookie);
  });
});
