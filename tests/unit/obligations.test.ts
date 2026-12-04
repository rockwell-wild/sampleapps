import { describe, expect, it } from "vitest";
import { dueInfo, isClosed } from "@/lib/obligations/types";

describe("dueInfo", () => {
  const today = "2026-12-04";
  it("flags a live obligation past its due date", () => {
    expect(dueInfo({ status: "open", dueDate: "2026-12-01" }, today)).toEqual({
      overdue: true,
      daysToDue: -3,
    });
  });
  it("is not overdue on the due date or before", () => {
    expect(dueInfo({ status: "blocked", dueDate: today }, today)).toEqual({
      overdue: false,
      daysToDue: 0,
    });
    expect(dueInfo({ status: "in_progress", dueDate: "2026-12-11" }, today).daysToDue).toBe(7);
  });
  it("ignores closed obligations and missing dates", () => {
    expect(dueInfo({ status: "done", dueDate: "2020-01-01" }, today).overdue).toBe(false);
    expect(dueInfo({ status: "waived", dueDate: "2020-01-01" }, today).daysToDue).toBeNull();
    expect(dueInfo({ status: "open", dueDate: null }, today).overdue).toBe(false);
  });
  it("treats done and waived as closed", () => {
    expect(["open", "in_progress", "blocked"].some((s) => isClosed(s as never))).toBe(false);
    expect(isClosed("done") && isClosed("waived")).toBe(true);
  });
});
