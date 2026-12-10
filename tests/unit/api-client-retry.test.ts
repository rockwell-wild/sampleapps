import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Review finding P2-3, browser side: every write carries an `Idempotency-Key`, and a write whose
 * response is lost (or whose first attempt is still running) is sent again with the same key.
 */

vi.mock("@/lib/q2c/toasts", () => ({ useToasts: { getState: () => ({ push: () => {} }) } }));
vi.mock("@/lib/api/log-store", () => ({ useApiLog: { getState: () => ({ push: () => {} }) } }));

const { apiFetch, ApiClientError } = await import("@/lib/api/client");

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function stubFetch(...steps: Array<Response | Error>) {
  const seen: Headers[] = [];
  const fn = vi.fn(async (_url: string, init: RequestInit) => {
    seen.push(new Headers(init.headers));
    const next = steps.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  });
  vi.stubGlobal("fetch", fn);
  return { fn, seen };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("apiFetch writes", () => {
  it("sends a key, and after a network failure sends the same key again", async () => {
    vi.useFakeTimers();
    const { fn, seen } = stubFetch(new TypeError("Failed to fetch"), reply(201, { id: "ord_1" }));
    const p = apiFetch("/api/v1/orders", { method: "POST", body: { accountId: "acc_1" } });
    await vi.runAllTimersAsync();
    await expect(p).resolves.toEqual({ id: "ord_1" });
    expect(fn).toHaveBeenCalledTimes(2);
    const key = seen[0]!.get("idempotency-key");
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[1]!.get("idempotency-key")).toBe(key);
  });

  it("waits and asks again while the first attempt is still running", async () => {
    vi.useFakeTimers();
    const busy = reply(409, {
      error: { code: "idempotency_in_progress", message: "Still running", requestId: "r" },
    });
    const { fn } = stubFetch(busy, reply(200, { ok: true }));
    const p = apiFetch("/api/v1/contracts/ctr_1/sign", { method: "POST", body: {} });
    await vi.runAllTimersAsync();
    await expect(p).resolves.toEqual({ ok: true });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("gives up after two retries and reports the failure", async () => {
    vi.useFakeTimers();
    const { fn } = stubFetch(new TypeError("a"), new TypeError("b"), new TypeError("c"));
    const p = apiFetch("/api/v1/orders", { method: "POST", body: {} });
    const settled = expect(p).rejects.toThrow("c");
    await vi.runAllTimersAsync();
    await settled;
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("does not retry a refusal", async () => {
    const { fn } = stubFetch(
      reply(422, { error: { code: "validation_failed", message: "Bad", requestId: "r" } }),
    );
    await expect(apiFetch("/api/v1/orders", { method: "POST", body: {} })).rejects.toBeInstanceOf(
      ApiClientError,
    );
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("uses the caller's key when one is given; reads carry none", async () => {
    const { seen } = stubFetch(reply(200, {}), reply(200, {}));
    await apiFetch("/api/v1/tasks", { method: "POST", body: {}, idempotencyKey: "form-1234-abcd" });
    await apiFetch("/api/v1/tasks");
    expect(seen[0]!.get("idempotency-key")).toBe("form-1234-abcd");
    expect(seen[1]!.get("idempotency-key")).toBeNull();
  });

  it("a cancelled request is not sent again", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const { fn } = stubFetch(new DOMException("aborted", "AbortError"));
    await expect(
      apiFetch("/api/v1/orders", { method: "POST", body: {}, signal: ctl.signal }),
    ).rejects.toThrow();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
