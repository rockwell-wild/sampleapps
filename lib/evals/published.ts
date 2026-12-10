import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { EvalResults, EvalTrace } from "./results";

/**
 * Reads the committed eval results for the public evals page. Files only, no API or model calls. The
 * files ship with the evals routes through `outputFileTracingIncludes` in next.config.ts.
 */

const RESULTS_DIR = path.join(process.cwd(), "evals/results");
export const RESULTS_FILE = path.join(RESULTS_DIR, "latest.json");
const TRACES_DIR = path.join(RESULTS_DIR, "traces");

const SAFE = /^[a-z0-9][a-z0-9-]{0,80}$/i;
const SCENARIO_ID = /^[a-z_]+-\d{2}$/;

export function readResults(file: string = RESULTS_FILE): EvalResults | null {
  try {
    const r = JSON.parse(readFileSync(file, "utf8")) as EvalResults;
    return r && r.version === 1 && Array.isArray(r.models) ? r : null;
  } catch {
    return null;
  }
}

/** One committed trace. The two path segments are checked, so a URL can never read another file. */
export function readTrace(modelSlug: string, scenarioId: string): EvalTrace | null {
  if (!SAFE.test(modelSlug) || !SCENARIO_ID.test(scenarioId)) return null;
  try {
    return JSON.parse(
      readFileSync(path.join(TRACES_DIR, modelSlug, `${scenarioId}.json`), "utf8"),
    ) as EvalTrace;
  } catch {
    return null;
  }
}

export const WRITE_UP_FILE = path.join(process.cwd(), "docs/deal-desk-agent.md");

/** The deal desk write-up (`docs/deal-desk-agent.md`), shown at /quote-to-cash/evals/write-up. */
export function readWriteUp(file: string = WRITE_UP_FILE): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}
