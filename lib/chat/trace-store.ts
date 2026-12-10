import "server-only";
import type { Store } from "@/lib/store";
import { SESSION_TTL_SECONDS } from "@/lib/session/sign";
import { clipJson, RUN_ID, type RunTrace } from "./trace";

/**
 * Run traces are kept with the session's chat history: same store, same TTL, cleared with it. They are
 * session data the visitor can open from the chat, not logs. All of a session's traces together stay
 * under `MAX_SESSION_TRACE_BYTES`; the oldest go first.
 */

export const MAX_SESSION_TRACE_BYTES = 200 * 1024;
/** One trace may use at most half the allowance, so a single huge turn cannot evict every other run. */
const MAX_TRACE_BYTES = MAX_SESSION_TRACE_BYTES / 2;

export const tracesKey = (sid: string) => `s:${sid}:chatruns`;

const size = (s: string) => Buffer.byteLength(s, "utf8");

/** Clips bodies harder until the trace fits, marking it compacted. */
export function fitTrace(t: RunTrace, max = MAX_TRACE_BYTES): string {
  let json = JSON.stringify(t);
  for (const chars of [1_000, 200]) {
    if (size(json) <= max) return json;
    const smaller: RunTrace = {
      ...t,
      compacted: true,
      steps: t.steps.map((s) => ({
        ...s,
        toolCalls: s.toolCalls.map((c) => ({
          ...c,
          args: clipJson(c.args, chars),
          result: clipJson(c.result, chars),
          api: c.api.map((e) => ({
            ...e,
            request: clipJson(e.request, chars),
            response: clipJson(e.response, chars),
          })),
        })),
      })),
    };
    json = JSON.stringify(smaller);
  }
  if (size(json) <= max) return json;
  // Still too big: keep the timeline and totals, drop the bodies.
  return JSON.stringify({
    ...t,
    compacted: true,
    steps: t.steps.map((s) => ({
      ...s,
      toolCalls: s.toolCalls.map((c) => ({
        ...c,
        args: null,
        result: null,
        api: c.api.map((e) => ({ ...e, request: null, response: null })),
      })),
    })),
  } satisfies RunTrace);
}

export async function saveTrace(store: Store, sid: string, t: RunTrace): Promise<void> {
  const key = tracesKey(sid);
  await store.hset(key, { [t.id]: fitTrace(t) });
  await store.expire(key, SESSION_TTL_SECONDS);
  const all = Object.entries(await store.hgetall(key)).map(([id, json]) => ({
    id,
    json,
    at: (() => {
      try {
        return String((JSON.parse(json) as RunTrace).startedAt ?? "");
      } catch {
        return "";
      }
    })(),
  }));
  let total = all.reduce((a, x) => a + size(x.json), 0);
  const drop: string[] = [];
  for (const x of all.sort((a, b) => a.at.localeCompare(b.at))) {
    if (total <= MAX_SESSION_TRACE_BYTES) break;
    if (x.id === t.id) continue;
    drop.push(x.id);
    total -= size(x.json);
  }
  if (drop.length) await store.hdel(key, ...drop);
}

export async function getTrace(store: Store, sid: string, id: string): Promise<RunTrace | null> {
  if (!RUN_ID.test(id)) return null;
  const raw = await store.hget(tracesKey(sid), id);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as RunTrace;
  } catch {
    return null;
  }
}
