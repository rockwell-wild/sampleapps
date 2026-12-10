import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { plainDashes, plainDashesStream } from "@/lib/chat/plain-dashes";
import { SYSTEM_PROMPT } from "@/lib/chat/system-prompt";

describe("no em dashes", () => {
  it("rewrites em and en dashes in assistant text", () => {
    expect(plainDashes("Done \u2014 next step")).toBe("Done, next step");
    expect(plainDashes("a\u2014b")).toBe("a, b");
    expect(plainDashes("pages 2\u20133")).toBe("pages 2-3");
  });

  it("rewrites only text deltas in the stream", async () => {
    const out: Array<{ type: string; delta?: string }> = [];
    const src = new ReadableStream({
      start(c) {
        c.enqueue({ type: "text-delta", id: "1", delta: "ok \u2014 fine" });
        c.enqueue({ type: "finish" });
        c.close();
      },
    });
    for await (const c of src.pipeThrough(plainDashesStream()) as unknown as AsyncIterable<{
      type: string;
      delta?: string;
    }>)
      out.push(c);
    expect(out).toEqual([{ type: "text-delta", id: "1", delta: "ok, fine" }, { type: "finish" }]);
  });

  it("tells the model not to use them", () => {
    expect(SYSTEM_PROMPT).toMatch(/Never use em dashes/);
  });

  it("keeps the repo free of em and en dashes (generated AGENTS.md excepted)", () => {
    const files = execFileSync("git", ["ls-files"], { encoding: "utf8" })
      .split("\n")
      .filter(
        (f) =>
          f &&
          !/^(AGENTS\.md|package-lock\.json|LICENSE)$/.test(f) &&
          !/\.(png|ico|jpg|woff2?)$/.test(f),
      );
    const bad = files.filter((f) => {
      try {
        return (
          execFileSync("grep", ["-lI", "-e", "\u2014", "-e", "\u2013", f], { encoding: "utf8" })
            .length > 0
        );
      } catch {
        return false;
      }
    });
    expect(bad).toEqual([]);
  });
});
