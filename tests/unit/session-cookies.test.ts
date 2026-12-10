import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Review finding P3-5: the session cookie carries its issue time in the signed value, expires 24 hours
 * after it, and is issued again while the visitor is active. In production both cookies use the
 * `__Host-` prefix, and cookies under the old names are moved over and removed.
 */

const SECRET = "x".repeat(40);
const HOUR = 60 * 60 * 1000;

describe("issue time in the signed value", async () => {
  const sign = await import("@/lib/session/sign");
  const now = Date.UTC(2026, 11, 10, 12);

  it("round-trips the id and the issue time", async () => {
    const id = sign.newSessionId();
    const value = await sign.signSessionId(id, SECRET, now);
    expect(value.split(".")).toHaveLength(3);
    expect(await sign.readSessionCookie(value, SECRET, now)).toEqual({
      id,
      issuedAt: Math.floor(now / 1000),
    });
  });

  it("expires 24 hours after it was issued, and refuses a time in the future", async () => {
    const id = sign.newSessionId();
    const value = await sign.signSessionId(id, SECRET, now);
    expect(await sign.verifySessionCookie(value, SECRET, now + 24 * HOUR)).toBe(id);
    expect(await sign.verifySessionCookie(value, SECRET, now + 24 * HOUR + 1000)).toBeNull();
    expect(await sign.verifySessionCookie(value, SECRET, now - 4 * 60 * 1000)).toBe(id);
    expect(await sign.verifySessionCookie(value, SECRET, now - 6 * 60 * 1000)).toBeNull();
  });

  it("the issue time is covered by the signature", async () => {
    const value = await sign.signSessionId(sign.newSessionId(), SECRET, now);
    const [id, iat, sig] = value.split(".");
    expect(
      await sign.verifySessionCookie(`${id}.${Number(iat) + 3600}.${sig}`, SECRET, now),
    ).toBeNull();
  });

  it("the old format is accepted until the cutoff, then refused", async () => {
    const id = sign.newSessionId();
    const current = await sign.signSessionId(id, SECRET, now);
    // The old value was `<id>.<HMAC(id)>`; rebuild one with the same key.
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(id)));
    const b64 = btoa(String.fromCharCode(...mac))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    const old = `${id}.${b64}`;
    expect(current).not.toBe(old);
    expect(await sign.readSessionCookie(old, SECRET, now)).toEqual({ id, issuedAt: null });
    expect(await sign.verifySessionCookie(old, SECRET, sign.LEGACY_ACCEPTED_UNTIL)).toBeNull();
  });

  it("asks for a new cookie once the current one is an hour old, or in the old format", () => {
    const iat = Math.floor(now / 1000);
    expect(sign.needsRefresh({ id: "a", issuedAt: iat }, now + HOUR - 1000)).toBe(false);
    expect(sign.needsRefresh({ id: "a", issuedAt: iat }, now + HOUR)).toBe(true);
    expect(sign.needsRefresh({ id: "a", issuedAt: null }, now)).toBe(true);
  });
});

describe("the proxy in a production build", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.resetModules();
  });

  async function load() {
    vi.resetModules();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SESSION_SECRET", SECRET);
    const sign = await import("@/lib/session/sign");
    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    const request = (cookie?: string) =>
      new NextRequest("https://apps.example.test/api/v1/session", {
        headers: cookie ? { cookie } : {},
      });
    const setCookies = (res: Response) => res.headers.getSetCookie();
    return { sign, proxy, request, setCookies };
  }

  it("mints both cookies with the __Host- prefix, Secure, for the whole site", async () => {
    const { proxy, request, setCookies } = await load();
    const set = setCookies(await proxy(request()));
    const sid = set.find((c) => c.startsWith("__Host-sid="))!;
    const did = set.find((c) => c.startsWith("__Host-did="))!;
    for (const c of [sid, did]) {
      expect(c).toMatch(/; Path=\//);
      expect(c).toMatch(/; Secure/);
      expect(c).toMatch(/; HttpOnly/);
      expect(c).toMatch(/; SameSite=lax/i);
      expect(c).not.toMatch(/Domain=/i);
    }
    expect(sid).toMatch(/Max-Age=86400/);
  });

  it("leaves a fresh cookie alone and issues it again once it is an hour old", async () => {
    const { sign, proxy, request, setCookies } = await load();
    const id = sign.newSessionId();
    const did = sign.newSessionId();
    const t0 = Date.now();
    vi.useFakeTimers({ now: t0, toFake: ["Date"] });
    const fresh = `__Host-sid=${await sign.signSessionId(id, SECRET, t0)}; __Host-did=${did}`;
    expect(setCookies(await proxy(request(fresh)))).toEqual([]);
    vi.setSystemTime(t0 + HOUR + 1000);
    const set = setCookies(await proxy(request(fresh)));
    expect(set).toHaveLength(1);
    const value = /^__Host-sid=([^;]+)/.exec(set[0]!)![1]!;
    expect(await sign.readSessionCookie(value, SECRET)).toEqual({
      id,
      issuedAt: Math.floor((t0 + HOUR + 1000) / 1000),
    });
  });

  it("moves cookies under the old names to the new ones, keeping the ids, and removes the old ones", async () => {
    const { sign, proxy, request, setCookies } = await load();
    const id = sign.newSessionId();
    const did = sign.newSessionId();
    const res = await proxy(request(`sid=${await sign.signSessionId(id, SECRET)}; did=${did}`));
    expect(res.headers.get("x-middleware-request-x-sid-new")).toBeNull();
    const set = setCookies(res);
    const sid = /^__Host-sid=([^;]+)/.exec(set.find((c) => c.startsWith("__Host-sid="))!)![1]!;
    expect(await sign.verifySessionCookie(sid, SECRET)).toBe(id);
    expect(set.find((c) => c.startsWith("__Host-did="))).toMatch(new RegExp(`^__Host-did=${did};`));
    for (const old of ["sid", "did"])
      expect(set.find((c) => c.startsWith(`${old}=`))).toMatch(/Max-Age=0/);
  });

  it("a handler reads the old names during the switch", async () => {
    const { sign } = await load();
    const { resolveSession } = await import("@/lib/session/server");
    const id = sign.newSessionId();
    const did = sign.newSessionId();
    const req = new Request("https://apps.example.test/api/v1/session", {
      headers: { cookie: `sid=${await sign.signSessionId(id, SECRET)}; did=${did}` },
    });
    expect(await resolveSession(req)).toEqual({ sid: id, isNew: false, did });
  });
});
