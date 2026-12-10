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
  it("offers the report tools for questions about reports and dashboards, not the contract ones", () => {
    const t = selectTools(["show closed won by industry as a chart"], [])!;
    expect(t).toEqual(expect.arrayContaining(["run_report", "report_fields", "add_to_dashboard"]));
    expect(t).not.toContain("sign_contract");
    const o = selectTools(["create a custom object"], [])!;
    expect(o).toEqual(expect.arrayContaining(["create_custom_object", "add_object_record"]));
  });
  it("keeps the topic across a follow-up that has no keywords, via recently used tools", () => {
    const t = selectTools(["yes please"], ["invite_reviewer"])!;
    expect(t).toContain("invite_reviewer");
    expect(t).toContain("sign_contract");
  });
  it("offers the catalog tools when a message names the AI products by a buyer's words", () => {
    for (const m of [
      "quote 200 token blocks",
      "pricing for an LLM platform",
      "we want copilot seats",
      "a fine-tuning sprint",
    ])
      expect(selectTools([m], [])!, m).toEqual(
        expect.arrayContaining(["search_catalog", "get_product", "configure_product"]),
      );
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
