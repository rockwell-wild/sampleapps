import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { RULES } from "@/lib/access/rules";
import {
  ALL_PERMISSIONS,
  PROFILES,
  effectivePermissions,
  sourceResource,
  isPermission,
} from "@/lib/access/model";

const dir = path.join(process.cwd(), "lib/api/endpoints");
const names = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".ts"))
  .flatMap((f) =>
    [
      ...fs
        .readFileSync(path.join(dir, f), "utf8")
        .matchAll(/^\s*name: "([a-z]+(?:\.[A-Za-z_]+)+)",/gm),
    ].map((m) => m[1]!),
  );

describe("access rules", () => {
  it("maps every endpoint, so a new one cannot be added unprotected", () => {
    expect(names.length).toBeGreaterThan(80);
    expect(names.filter((n) => !(n in RULES))).toEqual([]);
  });

  it("has no rules for endpoints that no longer exist", () => {
    expect(Object.keys(RULES).filter((n) => !names.includes(n))).toEqual([]);
  });

  it("only names real permissions", () => {
    for (const r of Object.values(RULES))
      if (r && r !== "dynamic") expect(isPermission(r), String(r)).toBe(true);
  });

  it("profiles only grant real permissions and keep the ladder in order", () => {
    for (const p of PROFILES) for (const x of p.permissions) expect(isPermission(x)).toBe(true);
    const n = (id: string) => effectivePermissions({ profile: id, sets: [] }, []).size;
    expect(n("admin")).toBe(ALL_PERMISSIONS.length);
    expect(n("admin")).toBeGreaterThan(n("manager"));
    expect(n("manager")).toBeGreaterThan(n("rep"));
    expect(n("rep")).toBeGreaterThan(n("support"));
    expect(n("readonly")).toBeGreaterThan(0);
  });

  it("only the administrator has setup, and unknown profiles grant nothing", () => {
    const has = (id: string) =>
      effectivePermissions({ profile: id, sets: [] }, []).has("setup:manage");
    expect(PROFILES.filter((p) => has(p.id)).map((p) => p.id)).toEqual(["admin"]);
    expect(effectivePermissions({ profile: "nope", sets: [] }, []).size).toBe(0);
  });

  it("permission sets stack on a profile, ignore unknown permissions and imply read", () => {
    const set = { id: "ps_aaaaaaaa", permissions: ["order:delete", "bogus:thing"] };
    const p = effectivePermissions({ profile: "readonly", sets: [set.id] }, [set]);
    expect(p.has("order:delete")).toBe(true);
    expect(p.has("bogus:thing")).toBe(false);
    expect(p.has("order:edit")).toBe(false);
    // A set that is not assigned does nothing.
    expect(effectivePermissions({ profile: "readonly", sets: [] }, [set]).has("order:delete")).toBe(
      false,
    );
  });

  it("maps report sources to the resource they read", () => {
    expect(sourceResource("lines")).toBe("order");
    expect(sourceResource("accounts")).toBe("account");
    expect(sourceResource("obj:obj_abcd1234")).toBe("record");
  });
});
