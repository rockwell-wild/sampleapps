import "server-only";
import { Redis } from "@upstash/redis";
import { allowMemoryStore, redisCredentials } from "@/lib/env";
import { createMemoryStore } from "./memory";
import { createUpstashStore } from "./upstash";
import type { Store } from "./types";

export type { Store } from "./types";

/** Thrown when no backing store is configured and the memory fallback is not allowed. */
export class NotConfiguredError extends Error {
  constructor(what: string) {
    super(`${what} is not configured`);
    this.name = "NotConfiguredError";
  }
}

const g = globalThis as unknown as { __memStore?: Store; __redis?: Redis };

export function getRedis(): Redis | null {
  const creds = redisCredentials();
  if (!creds) return null;
  g.__redis ??= new Redis({ url: creds.url, token: creds.token });
  return g.__redis;
}

/** Fails closed in production unless Redis is configured or ALLOW_MEMORY_STORE=1. */
export function getStore(): Store {
  const redis = getRedis();
  if (redis) return createUpstashStore(redis);
  if (!allowMemoryStore()) throw new NotConfiguredError("Session store");
  g.__memStore ??= createMemoryStore();
  return g.__memStore;
}
