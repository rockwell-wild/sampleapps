import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatEnv } from "../helpers/chat";

/**
 * P2-2: writes take JSON only, and nothing another site makes the browser send with the visitor's
 * cookie is accepted, including a GET with side effects.
 */

chatEnv();
vi.mock("botid/server", () => ({ checkBotId: vi.fn(async () => ({ isBot: false })) }));
const { toRoute } = await import("@/lib/api/endpoint");
const { createAccount } = await import("@/lib/api/endpoints/accounts");
const { listFlows } = await import("@/lib/api/endpoints/flows");
const { POST: chatPost } = await import("@/app/api/chat/route");
const { __resetMemoryLimiter } = await import("@/lib/rate-limit");
const { newSessionId, signSessionId } = await import("@/lib/session/sign");

let cookie = "";
beforeEach(async () => {
  __resetMemoryLimiter();
  chatEnv();
  cookie = `sid=${await signSessionId(newSessionId(), "s".repeat(40))}`;
});
afterEach(() => vi.unstubAllEnvs());

async function send(
  endpoint: Parameters<typeof toRoute>[0],
  method: string,
  url: string,
  headers: Record<string, string>,
  body?: string,
) {
  __resetMemoryLimiter();
  const res = await toRoute(endpoint)(
    new Request(`http://localhost${url}`, { method, headers: { cookie, ...headers }, body }),
    { params: Promise.resolve({}) },
  );
  return { status: res.status, body: (await res.json()) as any };
}
const create = (headers: Record<string, string>, body = '{"seed":"a=b"}') =>
  send(createAccount, "POST", "/api/v1/accounts", headers, body);

describe("content type", () => {
  it("a text/plain body that parses as JSON (what an HTML form can send) is refused with 415", async () => {
    const r = await create({ "content-type": "text/plain" });
    expect(r.status).toBe(415);
    expect(r.body.error.code).toBe("unsupported_media_type");
    expect((await create({})).status).toBe(415);
    expect((await create({ "content-type": "application/x-www-form-urlencoded" })).status).toBe(
      415,
    );
  });

  it("application/json, with or without a charset, is accepted", async () => {
    expect((await create({ "content-type": "application/json" })).status).toBe(201);
    expect((await create({ "content-type": "application/json; charset=utf-8" })).status).toBe(201);
  });
});

describe("cross-site requests", () => {
  const json = { "content-type": "application/json" };

  it("Sec-Fetch-Site other than same-origin or none is refused before anything runs", async () => {
    for (const site of ["cross-site", "same-site"]) {
      const r = await create({ ...json, "sec-fetch-site": site });
      expect(r.status, site).toBe(403);
      expect(r.body.error.code, site).toBe("bad_origin");
    }
    expect((await create({ ...json, "sec-fetch-site": "same-origin" })).status).toBe(201);
    expect((await create({ ...json, "sec-fetch-site": "none" })).status).toBe(201);
  });

  it("without Sec-Fetch-Site, a foreign or opaque Origin is refused and our own is accepted", async () => {
    expect((await create({ ...json, origin: "https://evil.example" })).status).toBe(403);
    expect((await create({ ...json, origin: "null" })).status).toBe(403);
    expect((await create({ ...json, origin: "http://localhost" })).status).toBe(201);
  });

  it("a GET with side effects cannot be triggered from another site", async () => {
    const r = await send(listFlows, "GET", "/api/v1/flows", { "sec-fetch-site": "cross-site" });
    expect(r.status).toBe(403);
    expect((await send(listFlows, "GET", "/api/v1/flows", {})).status).toBe(200);
  });

  it("the assistant route applies the same rules", async () => {
    const chat = (headers: Record<string, string>) =>
      chatPost(
        new Request("http://localhost/api/chat", {
          method: "POST",
          headers: { cookie, "x-vercel-forwarded-for": "198.51.100.9", ...headers },
          body: JSON.stringify({ message: "hello" }),
        }),
      );
    expect((await chat({ ...json, "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await chat({ "content-type": "text/plain" })).status).toBe(415);
    expect((await chat({ ...json, "sec-fetch-site": "same-origin" })).status).toBe(200);
  });
});
