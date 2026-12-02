import { describe, expect, it } from "vitest";
import { newSessionId, signSessionId, verifySessionCookie } from "@/lib/session/sign";

const SECRET = "x".repeat(40);

describe("session cookie signing", () => {
  it("round-trips a signed id", async () => {
    const id = newSessionId();
    expect(id).toHaveLength(22);
    const cookie = await signSessionId(id, SECRET);
    expect(await verifySessionCookie(cookie, SECRET)).toBe(id);
  });

  it("rejects a different secret, tampered id, or tampered signature", async () => {
    const id = newSessionId();
    const cookie = await signSessionId(id, SECRET);
    expect(await verifySessionCookie(cookie, "y".repeat(40))).toBeNull();
    const other = newSessionId();
    expect(await verifySessionCookie(`${other}.${cookie.slice(23)}`, SECRET)).toBeNull();
    expect(await verifySessionCookie(cookie.slice(0, -2) + "AA", SECRET)).toBeNull();
  });

  it("rejects malformed values", async () => {
    for (const v of [undefined, null, "", "abc", "a.b", `${"!".repeat(22)}.sig`, "x".repeat(200)]) {
      expect(await verifySessionCookie(v as string, SECRET)).toBeNull();
    }
  });
});
