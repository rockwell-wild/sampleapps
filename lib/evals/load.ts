import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { scenarioSchema, type Scenario } from "./scenario";

/** Reading scenario files. No model, store or chat code, so the public evals page can use it. */

export const SCENARIO_DIR = path.join(process.cwd(), "evals/scenarios");
export const HELDOUT_DIR = path.join(process.cwd(), "evals/heldout");

/** Reads and validates every scenario in a folder. Ids must be unique. */
export function loadScenarios(dir: string = SCENARIO_DIR): Scenario[] {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const out: Scenario[] = [];
  for (const f of files.sort()) {
    const raw = JSON.parse(readFileSync(path.join(dir, f), "utf8")) as unknown;
    const list = Array.isArray(raw) ? raw : [raw];
    for (const item of list) {
      const r = scenarioSchema.safeParse(item);
      if (!r.success)
        throw new Error(
          `${f}: ${(item as { id?: string }).id ?? "?"}: ${r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
        );
      out.push(r.data);
    }
  }
  const ids = out.map((s) => s.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) throw new Error(`Duplicate scenario id ${dup}`);
  return out;
}
