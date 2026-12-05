import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/objects")),
  ...(await import("@/lib/api/endpoints/navigation")),
};
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");
const { apiNameFrom, fieldIdFrom, validateValues } = await import("@/lib/objects/types");
const { resolveNav, EMPTY_NAV } = await import("@/lib/nav/items");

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

const FIELDS = [
  { id: "status", label: "Status", type: "picklist", required: true, options: ["Planned", "Done"] },
  { id: "crew", label: "Crew size", type: "number", required: false },
  { id: "when", label: "Scheduled", type: "date", required: false },
  { id: "account", label: "Account", type: "lookup", required: false },
];
const create = (over: object = {}) =>
  call(ep.createObject, "POST", "/api/v1/objects", {
    api: "installation",
    label: "Installation",
    plural: "Installations",
    description: "",
    fields: FIELDS,
    ...over,
  });

describe("names", () => {
  it("derives safe API names and unique field ids", () => {
    expect(apiNameFrom("Site Visit!")).toBe("site_visit");
    expect(apiNameFrom("9 lives")).toBe("lives");
    expect(fieldIdFrom("Status", ["status", "status_2"])).toBe("status_3");
  });
});

describe("validation", () => {
  const f = FIELDS as any;
  it("coerces, requires and rejects unknown keys", () => {
    expect(validateValues(f, { status: "Planned", crew: "4" }).values).toMatchObject({
      status: "Planned",
      crew: 4,
    });
    expect(validateValues(f, {}).errors.status).toContain("required");
    expect(validateValues(f, { status: "Nope" }).errors.status).toContain("listed");
    expect(validateValues(f, { status: "Done", when: "2026-02-30" }).errors.when).toBeTruthy();
    expect(validateValues(f, { status: "Done", extra: 1 }).errors.extra).toBe("Unknown field");
    expect(validateValues(f, { status: "Done", account: "acc_x" }).errors.account).toBeTruthy();
  });
});

describe("objects", () => {
  it("creates, lists with counts, rejects reserved and duplicate names", async () => {
    const r = await create();
    expect(r.status).toBe(201);
    expect(r.body.id).toMatch(/^obj_[a-z0-9]{8}$/);
    expect((await create()).status).toBe(409);
    expect((await create({ api: "orders" })).status).toBe(422);
    expect((await create({ api: "Bad Name" })).status).toBe(422);
    expect(
      (
        await create({
          api: "pick",
          fields: [{ id: "p", label: "P", type: "picklist", required: false }],
        })
      ).status,
    ).toBe(422);
    const list = await call(ep.listObjects, "GET", "/api/v1/objects");
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].recordCount).toBe(0);
  });

  it("works with records: validate, create, patch, lookup, delete, cascade", async () => {
    const def = (await create()).body;
    const acc = (await call(ep.createAccount, "POST", "/api/v1/accounts", {})).body;
    const path = `/api/v1/objects/${def.id}/records`;
    const bad = await call(
      ep.createObjectRecord,
      "POST",
      path,
      { name: "Site A", values: {} },
      { id: def.id },
    );
    expect(bad.status).toBe(422);
    expect(bad.body.error.details.errors.status).toContain("required");

    const ok = await call(
      ep.createObjectRecord,
      "POST",
      path,
      { name: "Site A", values: { status: "Planned", crew: 3, account: acc.id } },
      { id: def.id },
    );
    expect(ok.status).toBe(201);
    const missing = await call(
      ep.createObjectRecord,
      "POST",
      path,
      { name: "Site B", values: { status: "Done", account: "acc_zzzzzzzz" } },
      { id: def.id },
    );
    expect(missing.status).toBe(422);

    const patched = await call(
      ep.patchObjectRecord,
      "PATCH",
      `/api/v1/records/${ok.body.id}`,
      { values: { status: "Done" } },
      { id: ok.body.id },
    );
    expect(patched.body.values).toMatchObject({ status: "Done", crew: 3 });

    // Readable by API name too.
    const byApi = await call(
      ep.listObjectRecords,
      "GET",
      "/api/v1/objects/installation/records",
      undefined,
      { id: "installation" },
    );
    expect(byApi.body.data).toHaveLength(1);

    const gone = await call(ep.deleteObject, "DELETE", `/api/v1/objects/${def.id}`, undefined, {
      id: def.id,
    });
    expect(gone.body.recordsDeleted).toBe(1);
    expect(
      (
        await call(ep.getObjectRecord, "GET", `/api/v1/records/${ok.body.id}`, undefined, {
          id: ok.body.id,
        })
      ).status,
    ).toBe(404);
  });

  it("will not change a field's type, but can add and rename fields", async () => {
    const def = (await create()).body;
    const patch = (fields: unknown) =>
      call(ep.patchObject, "PATCH", `/api/v1/objects/${def.id}`, { fields }, { id: def.id });
    expect(
      (await patch(FIELDS.map((f) => (f.id === "crew" ? { ...f, type: "text" } : f)))).status,
    ).toBe(422);
    const added = await patch([
      ...FIELDS.map((f) => (f.id === "crew" ? { ...f, label: "Crew" } : f)),
      { id: "notes", label: "Notes", type: "longtext", required: false },
    ]);
    expect(added.status).toBe(200);
    expect(added.body.fields).toHaveLength(5);
  });

  it("removing a field removes its values, and records stay editable (review finding P2-6)", async () => {
    const def = (await create()).body;
    const rec = (
      await call(
        ep.createObjectRecord,
        "POST",
        `/api/v1/objects/${def.id}/records`,
        { name: "Site A", values: { status: "Planned", crew: 3 } },
        { id: def.id },
      )
    ).body;
    const fields = FIELDS.filter((f) => f.id !== "crew");
    expect(
      (await call(ep.patchObject, "PATCH", `/api/v1/objects/${def.id}`, { fields }, { id: def.id }))
        .status,
    ).toBe(200);
    const stored = await call(ep.getObjectRecord, "GET", `/api/v1/records/${rec.id}`, undefined, {
      id: rec.id,
    });
    expect(stored.body.values).toEqual({ status: "Planned" });
    const renamed = await call(
      ep.patchObjectRecord,
      "PATCH",
      `/api/v1/records/${rec.id}`,
      { name: "Site A2" },
      { id: rec.id },
    );
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ name: "Site A2", values: { status: "Planned" } });
    // a value for the removed field is still refused
    const stale = await call(
      ep.patchObjectRecord,
      "PATCH",
      `/api/v1/records/${rec.id}`,
      { values: { crew: 4 } },
      { id: rec.id },
    );
    expect(stale.status).toBe(422);
  });

  it("a record stored with a value for a field removed earlier can still be renamed", async () => {
    const def = (await create()).body;
    const rec = (
      await call(
        ep.createObjectRecord,
        "POST",
        `/api/v1/objects/${def.id}/records`,
        { name: "Site A", values: { status: "Planned" } },
        { id: def.id },
      )
    ).body;
    // as left by a field removal before removal cleaned up values
    const sid = cookie.slice(4).split(".")[0]!;
    const { getStore } = await import("@/lib/store");
    await getStore().hset(`s:${sid}:objrec`, {
      [rec.id]: JSON.stringify({ ...rec, values: { ...rec.values, size: "L" } }),
    });
    const renamed = await call(
      ep.patchObjectRecord,
      "PATCH",
      `/api/v1/records/${rec.id}`,
      { name: "Site A2" },
      { id: rec.id },
    );
    expect(renamed.status).toBe(200);
    expect(renamed.body.values).toEqual({ status: "Planned" });
  });

  it("caps objects per session", async () => {
    for (let i = 0; i < 8; i++) expect((await create({ api: `obj_${i}x` })).status).toBe(201);
    expect((await create({ api: "one_more" })).status).toBe(409);
  });
});

describe("navigation", () => {
  it("defaults to the standard order and adds objects", async () => {
    const def = (await create()).body;
    const r = await call(ep.getNavigation, "GET", "/api/v1/admin/navigation");
    const keys = r.body.items.map((i: any) => i.key);
    expect(keys.slice(0, 4)).toEqual(["overview", "reports", "accounts", "orders"]);
    expect(keys.at(-1)).toBe(`obj:${def.id}`);
    expect(r.body.customized).toBe(false);
  });

  it("saves order, hidden and labels; ignores unknown keys; keeps Settings visible; resets", async () => {
    const def = (await create()).body;
    const put = await call(ep.putNavigation, "PUT", "/api/v1/admin/navigation", {
      order: [`obj:${def.id}`, "orders", "nonsense", "overview"],
      hidden: ["bin", "settings", "gone"],
      labels: { orders: "Deals", nope: "x" },
    });
    expect(put.status).toBe(200);
    const items = put.body.items;
    expect(items.slice(0, 3).map((i: any) => i.key)).toEqual([
      `obj:${def.id}`,
      "orders",
      "overview",
    ]);
    expect(items.find((i: any) => i.key === "orders").label).toBe("Deals");
    expect(items.find((i: any) => i.key === "bin").hidden).toBe(true);
    expect(items.find((i: any) => i.key === "settings").hidden).toBe(false);
    expect(put.body.config.labels).toEqual({ orders: "Deals" });
    const reset = await call(ep.resetNavigation, "DELETE", "/api/v1/admin/navigation");
    expect(reset.body.customized).toBe(false);
    expect(reset.body.items[0].key).toBe("overview");
  });

  it("a deleted object disappears from the nav", () => {
    const items = resolveNav({ ...EMPTY_NAV, order: ["obj:obj_aaaaaaaa", "orders"] }, []);
    expect(items.some((i) => i.key.startsWith("obj:"))).toBe(false);
    expect(items[0]!.key).toBe("orders");
  });
});
