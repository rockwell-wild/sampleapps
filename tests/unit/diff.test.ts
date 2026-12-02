import { describe, expect, it } from "vitest";
import { diffLinesOfText, diffStats, summarizeDiff } from "@/lib/editor/diff";

const render = (lines: ReturnType<typeof diffLinesOfText>) =>
  lines.map((l) =>
    l.parts
      .map((p) =>
        p.type === "add" ? `[+${p.text}]` : p.type === "remove" ? `[-${p.text}]` : p.text,
      )
      .join(""),
  );

describe("text diff", () => {
  it("marks word-level changes within a line", () => {
    const lines = diffLinesOfText(
      "Payment is due within thirty days.",
      "Payment is due within sixty days.",
    );
    expect(render(lines)).toEqual(["Payment is due within [-thirty][+sixty] days."]);
    expect(lines[0]!.changed).toBe(true);
  });

  it("detects added and removed lines", () => {
    const lines = diffLinesOfText("one\ntwo\nthree", "one\nthree\nfour");
    expect(render(lines).join("|")).toContain("[-two");
    expect(render(lines).join("|")).toContain("[+four");
    expect(lines.some((l) => l.changed)).toBe(true);
  });

  it("identical texts have no changes", () => {
    const lines = diffLinesOfText("same\ntext", "same\ntext");
    expect(lines.every((l) => !l.changed)).toBe(true);
    expect(diffStats(lines)).toEqual({ added: 0, removed: 0 });
  });

  it("counts added and removed words", () => {
    expect(diffStats(diffLinesOfText("a b c", "a x y c"))).toEqual({ added: 2, removed: 1 });
  });

  it("collapses unchanged lines into gaps but keeps context", () => {
    const a = Array.from({ length: 10 }, (_, i) => `line ${i}`).join("\n");
    const b = a.replace("line 5", "line five");
    const rows = summarizeDiff(diffLinesOfText(a, b), 1);
    expect(
      rows.map((r) => (r.kind === "gap" ? `gap${r.hidden}` : r.line.changed ? "chg" : "ctx")),
    ).toEqual(["gap4", "ctx", "chg", "ctx", "gap3"]);
  });

  it("no gap marker when everything is close to a change", () => {
    const rows = summarizeDiff(diffLinesOfText("a\nb", "a\nB"), 1);
    expect(rows.every((r) => r.kind === "line")).toBe(true);
  });
});
