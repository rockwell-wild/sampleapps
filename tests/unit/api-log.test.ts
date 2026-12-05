import { beforeEach, describe, expect, it } from "vitest";
import {
  MAX_BODY_BYTES,
  applyFilters,
  buildCurl,
  clipBody,
  DEFAULT_FILTERS,
  statusLabel,
  tokenizeJson,
} from "@/lib/api/log-format";
import { parseLogMessage, sanitizeEvent } from "@/lib/api/log-sync-schema";
import { MAX_EVENTS, onLocalClear, onLocalEvent, useApiLog } from "@/lib/api/log-store";
import type { ApiLogEvent } from "@/lib/api/types";

const ev = (over: Partial<ApiLogEvent> = {}): ApiLogEvent => ({
  id: "r1",
  at: 1,
  method: "GET",
  path: "/api/v1/accounts",
  status: 200,
  latencyMs: 12,
  source: "ui",
  request: null,
  response: { ok: true },
  ...over,
});

describe("tokenizeJson", () => {
  const types = (v: unknown) =>
    tokenizeJson(v)
      .filter((t) => t.type !== "text")
      .map((t) => `${t.type}:${t.text}`);
  it("classifies keys, strings, numbers, booleans and null", () => {
    expect(types({ a: "x", b: 1.5, c: true, d: null, e: -2e3 })).toEqual([
      'key:"a"',
      'string:"x"',
      'key:"b"',
      "number:1.5",
      'key:"c"',
      "boolean:true",
      'key:"d"',
      "null:null",
      'key:"e"',
      "number:-2000",
    ]);
  });
  it("does not mistake keywords or digits inside strings for tokens", () => {
    expect(types({ note: 'true null 42 "quoted"' })).toEqual([
      'key:"note"',
      'string:"true null 42 \\"quoted\\""',
    ]);
  });
  it("round-trips: joining the tokens gives the pretty-printed JSON", () => {
    const v = { a: [1, 2, { b: "c\nd" }], e: {}, f: [] };
    expect(
      tokenizeJson(v)
        .map((t) => t.text)
        .join(""),
    ).toBe(JSON.stringify(v, null, 2));
  });
  it("handles primitives and undefined", () => {
    expect(tokenizeJson(null)).toEqual([{ type: "null", text: "null" }]);
    expect(tokenizeJson("hi")).toEqual([{ type: "string", text: '"hi"' }]);
    expect(tokenizeJson(42)).toEqual([{ type: "number", text: "42" }]);
    expect(
      tokenizeJson(undefined)
        .map((t) => t.text)
        .join(""),
    ).toBe("undefined");
  });
  it("treats an unicode-escaped string as one token", () => {
    expect(types({ s: "é\u0001" })).toHaveLength(2);
  });
});

describe("buildCurl", () => {
  const origin = "https://apps.example.test";
  it("GET has no body and no content-type, and the cookie is a placeholder", () => {
    const c = buildCurl(ev({ path: "/api/v1/orders?x=1" }), origin);
    expect(c).toBe(
      "curl 'https://apps.example.test/api/v1/orders?x=1' -H 'accept: application/json' -H 'x-api-source: ui' -H 'cookie: sid=<your session cookie>'",
    );
    expect(c).not.toContain("--data-raw");
  });
  it("POST includes method, content-type and the JSON body", () => {
    const c = buildCurl(
      ev({ method: "POST", path: "/api/v1/accounts", request: { seed: "demo" } }),
      origin,
    );
    expect(c).toContain("-X POST");
    expect(c).toContain("-H 'content-type: application/json'");
    expect(c).toContain(`--data-raw '{"seed":"demo"}'`);
  });
  it("escapes single quotes so the command cannot be broken out of", () => {
    const c = buildCurl(
      ev({
        method: "PATCH",
        path: "/api/v1/accounts/acc_1",
        request: { name: "O'Brien'; rm -rf /" },
      }),
      origin,
    );
    expect(c).toContain(`--data-raw '{"name":"O'\\''Brien'\\''; rm -rf /"}'`);
  });
  it("records the chatbot source as a header", () => {
    expect(buildCurl(ev({ source: "chatbot" }), origin)).toContain("x-api-source: chatbot");
  });
  it("never contains a real secret: only the placeholder cookie", () => {
    expect(buildCurl(ev({ method: "DELETE", path: "/api/v1/orders/o/lines/l" }), origin)).toContain(
      "<your session cookie>",
    );
  });
});

describe("applyFilters", () => {
  const events = [
    ev({ id: "a", at: 1, status: 200 }),
    ev({ id: "b", at: 2, status: 422, method: "POST", path: "/api/v1/pricing/quote" }),
    ev({ id: "c", at: 3, status: 500, source: "chatbot", path: "/api/v1/contracts" }),
    ev({ id: "d", at: 4, status: 0 }),
    ev({ id: "e", at: 5, status: 404, source: "chatbot", path: "/api/v1/orders/x" }),
  ];
  const ids = (f: Partial<typeof DEFAULT_FILTERS>) =>
    applyFilters(events, { ...DEFAULT_FILTERS, ...f }).map((e) => e.id);
  it("returns newest first", () => expect(ids({})).toEqual(["e", "d", "c", "b", "a"]));
  it("filters by source", () => {
    expect(ids({ source: "chatbot" })).toEqual(["e", "c"]);
    expect(ids({ source: "ui" })).toEqual(["d", "b", "a"]);
  });
  it("filters by status class", () => {
    expect(ids({ status: "2xx" })).toEqual(["a"]);
    expect(ids({ status: "4xx" })).toEqual(["e", "b"]);
    expect(ids({ status: "5xx" })).toEqual(["c"]);
    expect(ids({ status: "network" })).toEqual(["d"]);
  });
  it("searches method and path, case-insensitively, and combines filters", () => {
    expect(ids({ query: "PRICING" })).toEqual(["b"]);
    expect(ids({ query: "post" })).toEqual(["b"]);
    expect(ids({ query: "orders", source: "chatbot", status: "4xx" })).toEqual(["e"]);
    expect(ids({ query: "nope" })).toEqual([]);
  });
  it("does not mutate the input", () => {
    const copy = events.map((e) => e.id);
    applyFilters(events, DEFAULT_FILTERS);
    expect(events.map((e) => e.id)).toEqual(copy);
  });
});

describe("clipBody and statusLabel", () => {
  it("keeps small bodies and replaces huge ones with a marker", () => {
    expect(clipBody({ a: 1 })).toEqual({ a: 1 });
    expect(clipBody(null)).toBeNull();
    const big = { text: "x".repeat(MAX_BODY_BYTES + 10) };
    const clipped = clipBody(big) as { _truncated: boolean; bytes: number; preview: string };
    expect(clipped._truncated).toBe(true);
    expect(clipped.bytes).toBeGreaterThan(MAX_BODY_BYTES);
    expect(clipped.preview.length).toBeLessThan(2100);
  });
  it("labels statuses in words (not colour alone)", () => {
    expect([0, 200, 302, 404, 503].map(statusLabel)).toEqual([
      "Network error",
      "OK",
      "Redirect",
      "Client error",
      "Server error",
    ]);
  });
});

describe("channel message validation", () => {
  const good = {
    id: "r",
    at: 1,
    method: "GET",
    path: "/api/v1/x",
    status: 200,
    latencyMs: 1,
    source: "chatbot",
    request: null,
    response: {},
  };
  it("accepts well-formed messages", () => {
    expect(parseLogMessage({ t: "event", event: good })?.t).toBe("event");
    expect(parseLogMessage({ t: "hello" })?.t).toBe("hello");
    expect(parseLogMessage({ t: "clear" })?.t).toBe("clear");
    expect(parseLogMessage({ t: "popout", open: true })?.t).toBe("popout");
    expect(parseLogMessage({ t: "snapshot", events: [good] })?.t).toBe("snapshot");
  });
  it("rejects anything else", () => {
    for (const bad of [
      null,
      "x",
      1,
      {},
      { t: "nope" },
      { t: "event" },
      { t: "event", event: { ...good, method: "TRACE" } },
      { t: "event", event: { ...good, status: 999 } },
      { t: "event", event: { ...good, source: "admin" } },
      { t: "event", event: { ...good, path: "" } },
      { t: "snapshot", events: "x" },
      { t: "popout", open: "yes" },
    ]) {
      expect(parseLogMessage(bad)).toBeNull();
    }
  });
  it("re-clips oversized bodies on receipt", () => {
    const e = sanitizeEvent({
      ...good,
      method: "GET",
      source: "chatbot",
      response: { t: "y".repeat(MAX_BODY_BYTES + 5) },
    } as never);
    expect((e.response as { _truncated?: boolean })._truncated).toBe(true);
  });
});

describe("log store", () => {
  beforeEach(() => useApiLog.getState().clearSilently());

  it("push appends, ignores duplicates, and notifies local listeners only for new events", () => {
    const seen: string[] = [];
    const off = onLocalEvent((e) => seen.push(e.id));
    useApiLog.getState().push(ev({ id: "a" }));
    useApiLog.getState().push(ev({ id: "a" })); // duplicate
    useApiLog.getState().push(ev({ id: "b", at: 2 }));
    off();
    expect(useApiLog.getState().events.map((e) => e.id)).toEqual(["a", "b"]);
    expect(seen).toEqual(["a", "b"]);
  });

  it("ingest does not notify (so remote events are never re-broadcast)", () => {
    const seen: string[] = [];
    const off = onLocalEvent((e) => seen.push(e.id));
    useApiLog.getState().ingest(ev({ id: "remote" }));
    off();
    expect(seen).toEqual([]);
    expect(useApiLog.getState().events).toHaveLength(1);
  });

  it("is a ring buffer", () => {
    for (let i = 0; i < MAX_EVENTS + 25; i++)
      useApiLog.getState().push(ev({ id: `e${i}`, at: i + 1 }));
    const events = useApiLog.getState().events;
    expect(events).toHaveLength(MAX_EVENTS);
    expect(events[0]!.id).toBe("e25");
    expect(events.at(-1)!.id).toBe(`e${MAX_EVENTS + 24}`);
  });

  it("clear notifies, clearSilently does not", () => {
    let n = 0;
    const off = onLocalClear(() => n++);
    useApiLog.getState().push(ev());
    useApiLog.getState().clearSilently();
    expect(n).toBe(0);
    useApiLog.getState().push(ev({ id: "z", at: 9 }));
    useApiLog.getState().clear();
    off();
    expect(n).toBe(1);
    expect(useApiLog.getState().events).toEqual([]);
  });

  it("replaceAll swaps the buffer", () => {
    useApiLog.getState().push(ev({ id: "old" }));
    useApiLog.getState().replaceAll([ev({ id: "n1", at: 5 }), ev({ id: "n2", at: 6 })]);
    expect(useApiLog.getState().events.map((e) => e.id)).toEqual(["n1", "n2"]);
  });
});
