import { describe, expect, it } from "vitest";
import { createMemoryStore } from "@/lib/store/memory";

describe("memory store", () => {
  it("hash operations", async () => {
    const s = createMemoryStore();
    await s.hset("k", { a: "1", b: "2" });
    expect(await s.hget("k", "a")).toBe("1");
    expect(await s.hlen("k")).toBe(2);
    expect(await s.hgetall("k")).toEqual({ a: "1", b: "2" });
    await s.hdel("k", "a");
    expect(await s.hget("k", "a")).toBeNull();
  });

  it("expires keys", async () => {
    let t = 0;
    const s = createMemoryStore(() => t);
    await s.set("k", "v", 10);
    t = 9_999;
    expect(await s.get("k")).toBe("v");
    t = 10_000;
    expect(await s.get("k")).toBeNull();
  });

  it("incrBy sets ttl only on first creation", async () => {
    let t = 0;
    const s = createMemoryStore(() => t);
    expect(await s.incrBy("c", 5, 10)).toBe(5);
    t = 5_000;
    expect(await s.incrBy("c", 3, 10)).toBe(8);
    t = 10_000;
    expect(await s.get("c")).toBeNull();
  });

  it("deleteByPrefix removes only matching keys", async () => {
    const s = createMemoryStore();
    await s.hset("s:1:account", { a: "1" });
    await s.hset("s:1:order", { a: "1" });
    await s.hset("s:2:account", { a: "1" });
    await s.deleteByPrefix("s:1:");
    expect(await s.hlen("s:1:account")).toBe(0);
    expect(await s.hlen("s:2:account")).toBe(1);
  });
});
