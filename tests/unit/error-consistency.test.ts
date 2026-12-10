import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatEnv } from "../helpers/chat";

/**
 * Review finding P3-8: errors and rate-limit headers follow one shape across the API and the assistant.
 */

chatEnv();
vi.mock("botid/server", () => ({ checkBotId: vi.fn(async () => ({ isBot: false })) }));
const { toRoute } = await import("@/lib/api/endpoint");
const { createAccount } = await import("@/lib/api/endpoints/accounts");
const { listFlows } = await import("@/lib/api/endpoints/flows");
const { workspaceJoin } = await import("@/lib/api/endpoints/workspace");
const { POST: chatPost } = await import("@/app/api/chat/route");
const { POLICIES } = await import("@/lib/rate-limit/policies");
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

let cookie = "";
beforeEach(async () => {
  __resetMemoryLimiter();
  chatEnv();
  cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
});
afterEach(() => vi.unstubAllEnvs());

const json = { "content-type": "application/json" };
async function send(
  endpoint: Parameters<typeof toRoute>[0],
  method: string,
  url: string,
  body?: unknown,
) {
  const res = await toRoute(endpoint)(
    new Request(`http://localhost${url}`, {
      method,
      headers: { cookie, ...json },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );
  return { res, body: (await res.json()) as any };
}

describe("query parameters", () => {
  it("an endpoint that takes none refuses unknown ones, like a schema refuses unknown keys", async () => {
    const { res, body } = await send(listFlows, "GET", "/api/v1/flows?status=active");
    expect(res.status).toBe(422);
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.details.fieldErrors.status).toEqual(["Unrecognized parameter"]);
    expect((await send(listFlows, "GET", "/api/v1/flows")).res.status).toBe(200);
  });
});

describe("rate-limit headers", () => {
  it("report the budget closest to running out, not always the per-IP one", async () => {
    const read = (await send(listFlows, "GET", "/api/v1/flows")).res;
    expect(read.headers.get("ratelimit-limit")).toBe(String(POLICIES.apiSession.limit));
    const write = (await send(createAccount, "POST", "/api/v1/accounts", {})).res;
    expect(write.status).toBe(201);
    expect(write.headers.get("ratelimit-limit")).toBe(String(POLICIES.apiWriteSession.limit));
  });

  it("a refused workspace join says when to try again", async () => {
    let last: Response | undefined;
    for (let i = 0; i <= POLICIES.workspaceJoin.limit; i++)
      last = (await send(workspaceJoin, "POST", "/api/v1/workspace/join", { code: "ZZZZZ9" })).res;
    expect(last!.status).toBe(429);
    expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("a server with no SESSION_SECRET", () => {
  it("answers 503 not_configured, not 401 no_session, on the API and the assistant", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SESSION_SECRET", "");
    const api = await send(listFlows, "GET", "/api/v1/flows");
    expect(api.res.status).toBe(503);
    expect(api.body.error.code).toBe("not_configured");
    const chat = await chatPost(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { cookie, ...json, "x-vercel-forwarded-for": "198.51.100.40" },
        body: JSON.stringify({ message: "hello" }),
      }),
    );
    expect(chat.status).toBe(503);
  });
});

describe("assistant validation errors", () => {
  it("carry every issue in details, in the API's shape", async () => {
    const res = await chatPost(
      new Request("http://localhost/api/chat", {
        method: "POST",
        headers: { cookie, ...json, "x-vercel-forwarded-for": "198.51.100.41" },
        body: JSON.stringify({ message: "", extra: true }),
      }),
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe("validation_failed");
    const d = body.error.details;
    const count = (d.formErrors?.length ?? 0) + Object.keys(d.fieldErrors ?? {}).length;
    expect(count).toBeGreaterThanOrEqual(2);
  });
});
