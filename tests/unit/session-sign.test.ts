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
    // Flip the first signature character: the last base64url character carries unused bits, so
    // changing only the tail can leave the decoded signature identical and make this test flaky.
    const dot = cookie.indexOf(".") + 1;
    const flipped = cookie[dot] === "A" ? "B" : "A";
    expect(
      await verifySessionCookie(cookie.slice(0, dot) + flipped + cookie.slice(dot + 1), SECRET),
    ).toBeNull();
  });

  it("rejects malformed values", async () => {
    for (const v of [undefined, null, "", "abc", "a.b", `${"!".repeat(22)}.sig`, "x".repeat(200)]) {
      expect(await verifySessionCookie(v as string, SECRET)).toBeNull();
    }
  });
});
