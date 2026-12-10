#!/usr/bin/env node
// Runs the deal desk evals. Usage:
//   npm run evals -- --model mock
//   npm run evals -- --model groq:openai/gpt-oss-120b --smoke            (fits one free-plan day)
//   npm run evals -- --model matrix --cycle --with-heldout          (daily, free plan)
//   npm run evals -- --model mock --cycle --simulate-free-plan --state /tmp/cycle.json --traces /tmp/t --out /tmp/latest.json
// Options: --model mock|matrix|groq:<id>[,groq:<id>]  --cycle  --state file  --simulate-free-plan
//          --set public|heldout  --with-heldout  --smoke  --only id1,id2  --repeats N  --max-tokens N
//          --delay-ms N  --out file.json  --traces dir  --baseline evals/baseline.json  --max-drop 5
//          --write-baseline  --reference <gateway model id> --allow-billing (paid; never in CI)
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
  ["vitest", "run", "--config", "vitest.dealdesk-evals.config.ts", "--reporter=dot", "--silent=false"],
  { stdio: "inherit", env: { ...process.env, EVAL_ARGS: JSON.stringify(args) } },
);
process.exit(r.status ?? 1);
