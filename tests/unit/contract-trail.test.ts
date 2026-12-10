import { describe, expect, it } from "vitest";
import { appendAudit, appendStatus, capKeeping, MAX_AUDIT } from "@/lib/contracts/trail";
import type { AuditEvent } from "@/lib/contracts/types";

const ev = (type: AuditEvent["type"], i: number): AuditEvent => ({
  at: `2026-01-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
  type,
  detail: `#${i}`,
  actor: "You",
});

describe("capKeeping", () => {
  it("returns the list unchanged under the cap", () => {
    const l = [1, 2, 3];
    expect(capKeeping(l, 5, () => false)).toBe(l);
  });

  it("drops the oldest unpinned entries first and keeps order", () => {
    expect(capKeeping([1, 2, 3, 4, 5, 6], 4, (n) => n === 1)).toEqual([1, 4, 5, 6]);
  });

  it("never drops a pinned entry, even if that leaves the list over the cap", () => {
    expect(capKeeping([1, 2, 3], 1, () => true)).toEqual([1, 2, 3]);
  });
});

describe("contract trail", () => {
  it("keeps the signing events however many routine events follow", () => {
    let audit = [ev("created", 0), ev("signed", 1), ev("activated", 2)];
    for (let i = 3; i < 400; i++) audit = appendAudit(audit, ev("status_changed", i));
    expect(audit).toHaveLength(MAX_AUDIT);
    expect(audit.slice(0, 3).map((e) => e.type)).toEqual(["created", "signed", "activated"]);
    expect(audit.at(-1)!.detail).toBe("#399");
  });

  it("keeps the first status and every move to signed or active", () => {
    let h = appendStatus([], { at: "t", from: null, to: "draft", by: "System" });
    h = appendStatus(h, { at: "t", from: "approved", to: "signed", by: "A" });
    for (let i = 0; i < 200; i++)
      h = appendStatus(h, { at: "t", from: "draft", to: "in_review", by: "You" });
    expect(h[0]!.from).toBeNull();
    expect(h[1]!.to).toBe("signed");
  });
});
