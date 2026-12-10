import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));

const { defineEndpoint, json, toRoute, invoke } = await import("@/lib/api/endpoint");
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

const echo = defineEndpoint({
  name: "test.echo",
  method: "POST",
  path: "/api/v1/echo",
  output: z.strictObject({ hello: z.string() }),
  input: z.strictObject({ name: z.string().min(1).max(20) }),
  maxBodyBytes: 200,
  async run(_ctx, input) {
    return json({ hello: input.name });
  },
});
const ping = defineEndpoint({
  name: "test.ping",
  method: "GET",
  path: "/api/v1/ping",
  output: z.strictObject({ ok: z.boolean() }),
  async run() {
    return json({ ok: true });
  },
});

async function cookieFor(sid = newSessionId()) {
  return `sid=${await signSessionId(sid, "s".repeat(40))}`;
}
const post = (body: unknown, headers: Record<string, string> = {}, raw?: string) =>
  new Request("http://localhost/api/v1/echo", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: raw ?? JSON.stringify(body),
  });

beforeEach(() => __resetMemoryLimiter());

describe("toRoute", () => {
  it("rejects requests without a session", async () => {
    const res = await toRoute(ping)(new Request("http://localhost/api/v1/ping"));
    expect(res.status).toBe(401);
  });

  it("accepts a signed cookie and echoes a request id", async () => {
    const res = await toRoute(ping)(
      new Request("http://localhost/api/v1/ping", {
        headers: { cookie: await cookieFor(), "x-request-id": "req-1" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBe("req-1");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("replaces a request id that is too long or not plain (review finding P3-6)", async () => {
    for (const bad of ["x".repeat(65), "a b", "id;x", "<script>", "a".repeat(8000)]) {
      const res = await toRoute(ping)(
        new Request("http://localhost/api/v1/ping", {
          headers: { cookie: await cookieFor(), "x-request-id": bad },
        }),
      );
      const echoed = res.headers.get("x-request-id")!;
      expect(echoed).not.toBe(bad);
      expect(echoed).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it("rejects a forged cookie", async () => {
    const res = await toRoute(ping)(
      new Request("http://localhost/api/v1/ping", {
        headers: { cookie: `sid=${newSessionId()}.forged` },
      }),
    );
    expect(res.status).toBe(401);
  });

  it("validates input strictly (422, unknown keys rejected)", async () => {
    const cookie = await cookieFor();
    expect((await toRoute(echo)(post({ name: "ok" }, { cookie }))).status).toBe(200);
    expect((await toRoute(echo)(post({ name: "" }, { cookie }))).status).toBe(422);
    expect((await toRoute(echo)(post({ name: "a", extra: 1 }, { cookie }))).status).toBe(422);
  });

  it("400 on invalid JSON, 413 on oversize body", async () => {
    const cookie = await cookieFor();
    expect((await toRoute(echo)(post(null, { cookie }, "{nope"))).status).toBe(400);
    const big = JSON.stringify({ name: "a".repeat(500) });
    expect((await toRoute(echo)(post(null, { cookie }, big))).status).toBe(413);
  });

  it("413 when a lying content-length is exceeded by the stream", async () => {
    const cookie = await cookieFor();
    const res = await toRoute(echo)(
      post(null, { cookie, "content-length": "10" }, JSON.stringify({ name: "a".repeat(500) })),
    );
    expect(res.status).toBe(413);
  });

  it("rate limits per session with Retry-After", async () => {
    const cookie = await cookieFor();
    let last = 200;
    for (let i = 0; i < 31; i++) {
      last = (await toRoute(echo)(post({ name: "ok" }, { cookie }))).status;
    }
    expect(last).toBe(429);
    const res = await toRoute(echo)(post({ name: "ok" }, { cookie }));
    expect(res.headers.get("retry-after")).toBeTruthy();
  });

  it("rate limits per IP", async () => {
    let last = 200;
    for (let i = 0; i < 121; i++) {
      last = (
        await toRoute(ping)(
          new Request("http://localhost/api/v1/ping", {
            headers: { cookie: await cookieFor(), "x-vercel-forwarded-for": "203.0.113.9" },
          }),
        )
      ).status;
    }
    expect(last).toBe(429);
  });
});

describe("invoke (chatbot path)", () => {
  it("produces a chatbot-sourced log event and structured errors", async () => {
    const { getStore } = await import("@/lib/store");
    // A real store: every call is now checked against the session's profile first.
    const ctx = { requestId: "r1", sid: "s", ip: "1.1.1.1", store: getStore(), params: {} };
    const ok = await invoke(echo, ctx, { name: "x" });
    expect(ok.event).toMatchObject({
      source: "chatbot",
      status: 200,
      method: "POST",
      path: "/api/v1/echo",
    });
    const bad = await invoke(echo, ctx, { name: "" });
    expect(bad.event.status).toBe(422);
  });

  it("logs an unexpected error with its request id, never the input", async () => {
    const { getStore } = await import("@/lib/store");
    const boom = defineEndpoint({
      name: "test.boom",
      method: "POST",
      path: "/api/v1/boom",
      output: z.never(),
      input: z.strictObject({ name: z.string() }),
      async run() {
        throw new TypeError("broke");
      },
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const ctx = { requestId: "r2", sid: "s", ip: "1.1.1.1", store: getStore(), params: {} };
      const r = await invoke(boom, ctx, { name: "secret-input" });
      expect(r.result.status).toBe(500);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]).toEqual([
        "[api] test.boom failed (in-process)",
        { requestId: "r2", error: "TypeError: broke" },
      ]);
      expect(JSON.stringify(spy.mock.calls)).not.toContain("secret-input");
      // an expected refusal is not logged
      await invoke(echo, ctx, { name: "" });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("RATE_LIMIT_MULTIPLIER (test servers only)", () => {
  it("defaults to 1 and is clamped", async () => {
    const { effectivePolicy } = await import("@/lib/rate-limit");
    expect(effectivePolicy("apiIp").limit).toBe(120);
    vi.stubEnv("RATE_LIMIT_MULTIPLIER", "100");
    expect(effectivePolicy("apiIp").limit).toBe(12_000);
    vi.stubEnv("RATE_LIMIT_MULTIPLIER", "999999");
    expect(effectivePolicy("apiIp").limit).toBe(120_000);
    vi.stubEnv("RATE_LIMIT_MULTIPLIER", "-5");
    expect(effectivePolicy("apiIp").limit).toBe(120);
    vi.stubEnv("RATE_LIMIT_MULTIPLIER", "nope");
    expect(effectivePolicy("apiIp").limit).toBe(120);
    vi.stubEnv("RATE_LIMIT_MULTIPLIER", "");
  });
});

describe("clientIp (review finding P3-6)", async () => {
  const { clientIp } = await import("@/lib/api/endpoint");
  const req = (headers: Record<string, string>) => new Request("http://localhost/", { headers });

  it("reads the platform header first, then the usual forwarding headers off the platform", () => {
    expect(clientIp(req({ "x-vercel-forwarded-for": "198.51.100.1, 10.0.0.1" }))).toBe(
      "198.51.100.1",
    );
    expect(clientIp(req({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientIp(req({ "x-forwarded-for": "198.51.100.3, 10.0.0.1" }))).toBe("198.51.100.3");
  });

  it("on Vercel, ignores headers a client can set itself", () => {
    const before = process.env.VERCEL;
    process.env.VERCEL = "1";
    try {
      expect(clientIp(req({ "x-forwarded-for": "198.51.100.3" }))).toBe("unknown");
      expect(clientIp(req({ "x-real-ip": "198.51.100.2" }))).toBe("unknown");
      expect(clientIp(req({ "x-vercel-forwarded-for": "198.51.100.1" }))).toBe("198.51.100.1");
    } finally {
      if (before === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = before;
    }
  });
});
