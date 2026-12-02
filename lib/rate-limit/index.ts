import "server-only";
import { Ratelimit } from "@upstash/ratelimit";
import { allowMemoryStore } from "@/lib/env";
import { getRedis, NotConfiguredError } from "@/lib/store";
import { POLICIES, type PolicyName } from "./policies";

export interface LimitResult {
  ok: boolean;
  limit: number;
  remaining: number;
  /** Epoch ms when the window frees capacity. */
  resetAt: number;
}

type MemBuckets = Map<string, number[]>;
const g = globalThis as unknown as {
  __rlMem?: MemBuckets;
  __rlUpstash?: Map<PolicyName, Ratelimit>;
};

/**
 * Test-server only: scales every limit (e.g. so a whole Playwright suite, which mints many
 * sessions from one IP, does not trip the per-IP session cap). Unset in production, so 1.
 */
function limitMultiplier(): number {
  const n = Number(process.env.RATE_LIMIT_MULTIPLIER ?? 1);
  return Number.isFinite(n) ? Math.min(Math.max(Math.floor(n), 1), 1000) : 1;
}

export function effectivePolicy(policy: PolicyName) {
  const p = POLICIES[policy];
  return { limit: p.limit * limitMultiplier(), windowSeconds: p.windowSeconds };
}

function memoryLimit(policy: PolicyName, key: string, now = Date.now()): LimitResult {
  const { limit, windowSeconds } = effectivePolicy(policy);
  const buckets: MemBuckets = (g.__rlMem ??= new Map());
  const id = `${policy}:${key}`;
  const windowMs = windowSeconds * 1000;
  const hits = (buckets.get(id) ?? []).filter((t: number) => t > now - windowMs);
  if (hits.length >= limit) {
    buckets.set(id, hits);
    return { ok: false, limit, remaining: 0, resetAt: hits[0]! + windowMs };
  }
  hits.push(now);
  buckets.set(id, hits);
  return { ok: true, limit, remaining: limit - hits.length, resetAt: now + windowMs };
}

function upstashFor(policy: PolicyName): Ratelimit | null {
  const redis = getRedis();
  if (!redis) return null;
  const cache = (g.__rlUpstash ??= new Map());
  let rl = cache.get(policy);
  if (!rl) {
    const { limit, windowSeconds } = effectivePolicy(policy);
    rl = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(limit, `${windowSeconds} s`),
      prefix: `rl:${policy}`,
      analytics: false,
    });
    cache.set(policy, rl);
  }
  return rl;
}

/**
 * Consume one unit. Fails closed: if the limiter backend errors or is unconfigured
 * (and memory is not explicitly allowed), the caller must reject the request.
 */
export async function consume(policy: PolicyName, key: string): Promise<LimitResult> {
  const rl = upstashFor(policy);
  if (rl) {
    const r = await rl.limit(key);
    return { ok: r.success, limit: r.limit, remaining: r.remaining, resetAt: r.reset };
  }
  if (!allowMemoryStore()) throw new NotConfiguredError("Rate limiter");
  return memoryLimit(policy, key);
}

/** Test helper. */
export function __resetMemoryLimiter(): void {
  g.__rlMem = new Map();
}
