import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Every seeded contact belongs to its account: the email domain is derived from the account name and sits
 * under the reserved .example TLD, and nothing else in the seed data looks like real contact details.
 */
vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
vi.stubEnv("DEMO_PRELOAD", "1");
const { toRoute } = await import("@/lib/api/endpoint");
const ep = {
  ...(await import("@/lib/api/endpoints/accounts")),
  ...(await import("@/lib/api/endpoints/orders")),
  ...(await import("@/lib/api/endpoints/contracts")),
  ...(await import("@/lib/api/endpoints/assets")),
  ...(await import("@/lib/api/endpoints/amendments")),
  ...(await import("@/lib/api/endpoints/tasks")),
  ...(await import("@/lib/api/endpoints/notes")),
  ...(await import("@/lib/api/endpoints/obligations")),
  ...(await import("@/lib/api/endpoints/samples")),
};
const { accountDomain, generateAccountFields } = await import("@/lib/accounts/generate");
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

/** A new session is preloaded; the other sample kinds are loaded on top, so every seed path runs. */
async function everythingSeeded() {
  const accounts = (await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data as any[];
  for (const kind of ["large-order", "portfolio", "deals"])
    await call(ep.loadSample, "POST", "/api/v1/samples", { kind });
  const all = (await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data as any[];
  expect(all.length).toBeGreaterThanOrEqual(accounts.length);
  return all;
}

describe("seeded contacts match their account", () => {
  it("every seeded email ends in .example and its domain comes from the account name", async () => {
    const accounts = await everythingSeeded();
    expect(accounts.length).toBeGreaterThanOrEqual(10);
    for (const a of accounts) {
      const email: string = a.billingContact.email;
      expect(email, a.name).toMatch(/^[a-z]+\.[a-z]+@[a-z0-9]+\.example$/);
      expect(email.endsWith(".example"), a.name).toBe(true);
      expect(email.split("@")[1], a.name).toBe(accountDomain(a.name));
      // The mailbox is the contact's own name.
      expect(email.split("@")[0], a.name).toBe(
        a.billingContact.name.toLowerCase().replace(/\s+/g, "."),
      );
    }
  });

  it("the reported case: Harborline Foods' signer is on harborlinefoods.example", async () => {
    const accounts = await everythingSeeded();
    const harborline = accounts.find((a) => a.name === "Harborline Foods Co.");
    expect(harborline.billingContact.email.endsWith("@harborlinefoods.example")).toBe(true);
    expect(harborline.billingContact.email).not.toContain("fablebridge");
  });

  it("no record in any seed carries a real-looking email or IP address", async () => {
    await everythingSeeded();
    const dump: unknown[] = [];
    const list = async (e: Parameters<typeof toRoute>[0], url: string) =>
      (await call(e, "GET", url)).body.data as any[];
    dump.push(await list(ep.listAccounts, "/api/v1/accounts"));
    dump.push(await list(ep.listOrders, "/api/v1/orders"));
    dump.push(await list(ep.listAssets, "/api/v1/assets"));
    dump.push(await list(ep.listAmendments, "/api/v1/amendments"));
    dump.push(await list(ep.listTasks, "/api/v1/tasks"));
    dump.push(await list(ep.listNotes, "/api/v1/notes"));
    dump.push(await list(ep.listObligations, "/api/v1/obligations"));
    const contracts = await list(ep.listContracts, "/api/v1/contracts");
    expect(contracts.length).toBeGreaterThan(0);
    for (const c of contracts)
      dump.push(
        (await call(ep.getContract, "GET", `/api/v1/contracts/${c.id}`, undefined, { id: c.id }))
          .body,
      );

    const text = JSON.stringify(dump);
    const emails = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
    expect(emails.length).toBeGreaterThan(0);
    for (const e of emails) expect(e, e).toMatch(/\.example$/);
    // Addresses are from the documentation ranges (RFC 5737), never routable ones.
    const ips = text.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) ?? [];
    for (const ip of ips) expect(ip, ip).toMatch(/^(192\.0\.2|198\.51\.100|203\.0\.113)\./);
    const urls = text.match(/https?:\/\/[^\s"\\]+/g) ?? [];
    for (const u of urls) expect(new URL(u).hostname, u).toMatch(/\.example$/);
  });
});

describe("the generator", () => {
  it("derives the domain from the final account name, whatever the seed", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 12 }),
        fc.constantFrom("US", "GB", "DE", "JP"),
        fc.stringMatching(/^[A-Z][a-z]{2,10} [A-Z][a-z]{2,10}( (Inc\.|Ltd|GmbH))?$/),
        (seed, country, name) => {
          for (const f of [
            generateAccountFields(seed, { country }),
            generateAccountFields(seed, { country, name }),
          ]) {
            const domain = f.billingContact.email.split("@")[1] ?? "";
            expect(domain.endsWith(".example")).toBe(true);
            expect(domain).toBe(accountDomain(f.name));
          }
        },
      ),
    );
  });

  it("a fixed name changes only the name and the email domain, not the rest of the seeded fields", () => {
    const a = generateAccountFields("seed-1", { country: "US" });
    const b = generateAccountFields("seed-1", { country: "US", name: "Harborline Foods Co." });
    expect({ ...b, name: a.name, billingContact: { ...b.billingContact, email: "" } }).toEqual({
      ...a,
      billingContact: { ...a.billingContact, email: "" },
    });
    expect(b.billingContact.email.endsWith("@harborlinefoods.example")).toBe(true);
  });

  it("accountDomain", () => {
    expect(accountDomain("Harborline Foods Co.")).toBe("harborlinefoods.example");
    expect(accountDomain("Meridian Global Holdings")).toBe("meridianglobal.example");
    expect(accountDomain("Asahigaoka Kogyo KK")).toBe("asahigaokakogyo.example");
  });

  it("renaming an account moves a generated contact email, but keeps one the user typed", async () => {
    const [a] = (await call(ep.listAccounts, "GET", "/api/v1/accounts")).body.data as any[];
    const renamed = await call(
      ep.patchAccount,
      "PATCH",
      `/api/v1/accounts/${a.id}`,
      { name: "Willowmere Steelworks Ltd" },
      { id: a.id },
    );
    const email = renamed.body.billingContact.email as string;
    expect(email.endsWith("@willowmeresteelworks.example")).toBe(true);
    expect(email.split("@")[0]).toBe(a.billingContact.email.split("@")[0]);

    const typed = await call(
      ep.patchAccount,
      "PATCH",
      `/api/v1/accounts/${a.id}`,
      { billingContact: { email: "me@mine.example" } },
      { id: a.id },
    );
    expect(typed.body.billingContact.email).toBe("me@mine.example");
    const again = await call(
      ep.patchAccount,
      "PATCH",
      `/api/v1/accounts/${a.id}`,
      { name: "Another Name Inc" },
      { id: a.id },
    );
    expect(again.body.billingContact.email).toBe("me@mine.example");
  });
});
