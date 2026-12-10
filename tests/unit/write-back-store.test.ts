import { describe, expect, it, vi } from "vitest";
import { createMemoryStore } from "@/lib/store/memory";
import type { Store } from "@/lib/store/types";
import { writeBackStore } from "@/lib/store/write-back";

/** A memory store that counts the calls made to it. */
function counted() {
  const base = createMemoryStore();
  const calls: string[] = [];
  const store = Object.fromEntries(
    Object.entries(base).map(([name, fn]) => [
      name,
      (...args: unknown[]) => (calls.push(name), (fn as (...a: unknown[]) => unknown)(...args)),
    ]),
  ) as unknown as Store;
  return { base, store, calls };
}

describe("writeBackStore", () => {
  it("reads its own writes, and writes nothing until flushed", async () => {
    const { base, store } = counted();
    await base.hset("h", { a: "1", b: "2" });
    const wb = writeBackStore(store);
    await wb.store.hset("h", { c: "3" });
    await wb.store.hdel("h", "a");
    expect(await wb.store.hgetall("h")).toEqual({ b: "2", c: "3" });
    expect(await wb.store.hget("h", "a")).toBeNull();
    expect(await wb.store.hlen("h")).toBe(2);
    expect(await base.hgetall("h")).toEqual({ a: "1", b: "2" });
    await wb.flush();
    expect(await base.hgetall("h")).toEqual({ b: "2", c: "3" });
  });

  it("decides compare-and-set and set-if-absent against buffered values", async () => {
    const wb = writeBackStore(createMemoryStore());
    await wb.store.hset("h", { r: "v1" });
    expect(await wb.store.hsetIfEquals("h", "r", "v0", "v2")).toBe(false);
    expect(await wb.store.hsetIfEquals("h", "r", "v1", "v2")).toBe(true);
    expect(await wb.store.hget("h", "r")).toBe("v2");
    expect(await wb.store.setNx("lock", "a", 60)).toBe(true);
    expect(await wb.store.setNx("lock", "b", 60)).toBe(false);
    expect(await wb.store.get("lock")).toBe("a");
  });

  it("flushes counters as one increment, so a concurrent increment is not lost", async () => {
    const { base, store, calls } = counted();
    await base.incrBy("n", 10, 60);
    const wb = writeBackStore(store);
    for (let i = 0; i < 50; i++) await wb.store.incrBy("n", 2, 60);
    expect(await wb.store.get("n")).toBe("110");
    await base.incrBy("n", 5, 60); // another request, meanwhile
    calls.length = 0;
    await wb.flush();
    expect(calls.filter((c) => c === "incrBy")).toHaveLength(1);
    expect(await base.get("n")).toBe("115");
  });

  it("applies set-if-absent then increments at flush, as the byte counter uses them", async () => {
    const { base, store } = counted();
    const wb = writeBackStore(store);
    await wb.store.setNx("bytes", "100", 60);
    await wb.store.incrBy("bytes", 20, 60);
    await wb.flush();
    expect(await base.get("bytes")).toBe("120");
  });

  it("reads each key once, however often it is used, and sets TTLs once at the end", async () => {
    const { store, calls } = counted();
    const wb = writeBackStore(store);
    for (let i = 0; i < 200; i++) {
      await wb.store.hget("h", `f${i}`);
      await wb.store.hset("h", { [`f${i}`]: "x" });
      await wb.store.expire("h", 60);
    }
    expect(calls).toEqual(["hgetall"]);
    await wb.flush();
    expect(calls.slice(1).sort()).toEqual(["expire", "hset"]);
  });

  it("splits a large hash write into requests of bounded size", async () => {
    const { base, store, calls } = counted();
    const wb = writeBackStore(store);
    const big = "x".repeat(200 * 1024);
    for (let i = 0; i < 6; i++) await wb.store.hset("h", { [`f${i}`]: big });
    await wb.flush();
    expect(calls.filter((c) => c === "hset").length).toBeGreaterThan(1);
    expect(await base.hlen("h")).toBe(6);
  });

  it("forgets buffered writes to keys it deletes", async () => {
    const { base, store } = counted();
    const wb = writeBackStore(store);
    await wb.store.hset("s:1:order", { o: "1" });
    await wb.store.incrBy("s:1:bytes", 5, 60);
    await wb.store.deleteByPrefix("s:1:");
    expect(await wb.store.hgetall("s:1:order")).toEqual({});
    await wb.flush();
    expect(await base.hgetall("s:1:order")).toEqual({});
    expect(await base.get("s:1:bytes")).toBeNull();
  });
});

vi.stubEnv("ALLOW_MEMORY_STORE", "1");
vi.stubEnv("SESSION_SECRET", "s".repeat(40));
vi.stubEnv("DEMO_PRELOAD", "1");

describe("first request of a new session", () => {
  it("seeds the examples in a few dozen store calls, with an exact byte count", async () => {
    const { toRoute } = await import("@/lib/api/endpoint");
    const { listAccounts } = await import("@/lib/api/endpoints/accounts");
    const { getStore } = await import("@/lib/store");
    const { KINDS } = await import("@/lib/data/records");
    const { newSessionId, signSessionId } = await import("@/lib/session/sign");
    const shared = getStore() as unknown as Record<string, (...a: unknown[]) => unknown>;
    const calls: string[] = [];
    const originals = { ...shared };
    for (const [name, fn] of Object.entries(originals))
      if (typeof fn === "function")
        shared[name] = (...a: unknown[]) => (calls.push(name), fn(...a));
    try {
      const sid = newSessionId();
      const res = await toRoute(listAccounts)(
        new Request("http://localhost/api/v1/accounts", {
          headers: { cookie: `sid=${await signSessionId(sid, "s".repeat(40))}` },
        }),
        { params: Promise.resolve({}) },
      );
      expect(res.status).toBe(200);
      expect(((await res.json()) as { data: unknown[] }).data.length).toBeGreaterThanOrEqual(8);
      // Before the write-back buffer this was about 650, each one a sequential round trip.
      expect(calls.length).toBeLessThan(120);

      const store = getStore();
      let stored = 0;
      for (const kind of KINDS)
        for (const v of Object.values(await store.hgetall(`s:${sid}:${kind}`)))
          stored += new TextEncoder().encode(v).byteLength;
      expect(Number(await store.get(`s:${sid}:bytes`))).toBe(stored);
    } finally {
      Object.assign(shared, originals);
    }
  });
});
