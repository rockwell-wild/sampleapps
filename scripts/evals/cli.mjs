#!/usr/bin/env node
// Runs the deal desk evals. Usage:
//   npm run evals -- --model mock
//   npm run evals -- --model groq:openai/gpt-oss-120b --smoke --max-tokens 250000
//   npm run evals -- --model matrix --with-heldout --out evals/results/latest.json --traces evals/results/traces
// Options: --model mock|matrix|groq:<id>[,groq:<id>]  --reference <gateway model id>  --set public|heldout
//          --with-heldout  --smoke  --only id1,id2  --repeats N  --max-tokens N  --delay-ms N
//          --out file.json  --traces dir  --baseline evals/baseline.json  --max-drop 5  --write-baseline
// The runner is a vitest file so it gets the app's path aliases and server-only stub without a new
// dependency; this wrapper only turns flags into one JSON environment variable.
import { spawnSync } from "node:child_process";

const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith("--")) continue;
  const key = a.slice(2);
  const next = argv[i + 1];
  if (next === undefined || next.startsWith("--")) args[key] = true;
  else {
    args[key] = next;
    i++;
  }
}
if (args.help) {
  console.log(
    "npm run evals -- --model mock|groq:<id> [--set public|heldout] [--smoke] [--only ids] [--repeats N] [--max-tokens N] [--delay-ms N] [--out file] [--baseline file] [--max-drop N] [--write-baseline]",
  );
  process.exit(0);
}
const r = spawnSync(
  "npx",
  ["vitest", "run", "--config", "vitest.evals.config.ts", "--reporter=dot", "--silent=false"],
  { stdio: "inherit", env: { ...process.env, EVAL_ARGS: JSON.stringify(args) } },
);
process.exit(r.status ?? 1);
