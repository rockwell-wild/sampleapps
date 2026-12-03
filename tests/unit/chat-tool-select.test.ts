import { describe, expect, it } from "vitest";
import { selectTools } from "@/lib/chat/tool-select";

describe("selectTools", () => {
  it("offers every tool when nothing in the conversation points at a topic", () => {
    expect(selectTools(["hello there"], [])).toBeUndefined();
  });
  it("narrows to the topic of the last messages and keeps the small core", () => {
    const t = selectTools(["Create a new account in Berlin"], [])!;
    expect(t).toEqual(expect.arrayContaining(["create_account", "list_records"]));
    expect(t).not.toContain("amend_lines");
    expect(t).not.toContain("sign_contract");
    expect(t.length).toBeLessThan(10);
  });
  it("keeps the topic across a follow-up that has no keywords, via recently used tools", () => {
    const t = selectTools(["yes please"], ["invite_reviewer"])!;
    expect(t).toContain("invite_reviewer");
    expect(t).toContain("sign_contract");
  });
  it("only the last two visitor messages count", () => {
    const t = selectTools(["amend the contract", "hi", "show my accounts"], [])!;
    expect(t).not.toContain("amend_lines");
    expect(t).toContain("get_account");
  });
  it("never offers a name that is not a real tool", async () => {
    const { buildTools } = await import("@/lib/chat/tools");
    const real = Object.keys(
      buildTools({ sid: "s", ip: "i", store: {} as never, emit: () => undefined }, { n: 0 }),
    );
    const all = new Set<string>();
    for (const w of ["account", "catalog", "order", "contract", "amend"])
      for (const n of selectTools([`${w}`], []) ?? []) all.add(n);
    for (const n of all) expect(real).toContain(n);
  });
});
