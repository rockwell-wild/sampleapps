import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/access")),
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/transfer")),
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
const as = (user: string) => call(ep.putAccess, "PUT", "/api/v1/access", { user, sets: [] });
const give = (kind: string, id: string, owner: string, cascade?: boolean) =>
  call(ep.transferOwner, "POST", "/api/v1/owner", { kind, id, owner, cascade });

describe("ownership transfer", () => {
  it("a rep cannot hand records around, a manager can, and the new owner can then edit", async () => {
    await as("u_rep1");
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const denied = await give("account", a.id, "u_rep2");
    expect(denied.status).toBe(403);
    expect(denied.body.error.details.permission).toBe("records:edit_all");

    await as("u_mgr");
    expect((await give("account", a.id, "u_rep2")).status).toBe(200);
    const edit = (user: string) =>
      as(user).then(() =>
        call(
          ep.patchAccount,
          "PATCH",
          `/api/v1/accounts/${a.id}`,
          { name: "Moved Co" },
          { id: a.id },
        ),
      );
    expect((await edit("u_rep2")).status).toBe(200);
    expect((await edit("u_rep1")).status).toBe(403);
  });

  it("moving an account can bring its orders and contracts along", async () => {
    await as("u_rep1");
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const o = (await call(ep.createOrder, "POST", "/api/v1/orders", { accountId: a.id })).body;
    await as("u_mgr");
    const alone = await give("account", a.id, "u_rep2");
    expect(alone.body.moved).toHaveLength(1);
    expect(
      (await call(ep.getOrder, "GET", `/api/v1/orders/${o.id}`, undefined, { id: o.id })).body
        .ownerId,
    ).toBe("u_rep1");
    const all = await give("account", a.id, "u_mgr", true);
    expect(all.body.moved.map((m: { kind: string }) => m.kind).sort()).toEqual([
      "account",
      "order",
    ]);
    expect(
      (await call(ep.getOrder, "GET", `/api/v1/orders/${o.id}`, undefined, { id: o.id })).body
        .ownerId,
    ).toBe("u_mgr");
  });

  it("refuses read only owners, unknown people and missing records", async () => {
    const a = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    expect((await give("account", a.id, "u_ro")).status).toBe(422);
    expect((await give("account", a.id, "u_nobody")).status).toBe(422);
    expect((await give("account", "acc_zzzzzzzz", "u_mgr")).status).toBe(404);
  });
});
