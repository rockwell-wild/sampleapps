import type { RunLike, ScenarioRun } from "./suite";

/**
 * The live matrix as a multi-day cycle, so it fits the free plan's daily caps. Each day every model runs
 * until its share of the day is used, and the state records what is done. Work runs pass by pass: every
 * scenario once, then the held-out set, then the second and third repeats. Each completed pass across all
 * models publishes results, so the page refreshes after the first pass and gains repeats later. Pure.
 */

export interface CompactRun extends Omit<ScenarioRun, "result"> {
  result: Pick<ScenarioRun["result"], "model" | "latencyMs" | "firstToolMs" | "tokens" | "costUsd">;
}

export interface CycleState {
  version: 1;
  /** Models, repeats and scenario ids: a change starts a new cycle. */
  key: string;
  startedAt: string;
  models: string[];
  repeats: number;
  scenarioIds: string[];
  heldoutIds: string[];
  runs: Record<string, CompactRun[]>;
  heldout: Record<string, { done: string[]; passed: number }>;
  /** Which run each committed trace is from, per model and scenario. */
  traces: Record<string, Record<string, { pass: boolean; repeat: number }>>;
  /** A ledger of what each day used, per model. */
  days: Array<{
    date: string;
    model: string;
    runs: number;
    tokens: number;
    requests: number;
    stopped: string | null;
  }>;
  publishedPasses: number;
}

export const cycleKey = (models: string[], repeats: number, ids: string[], held: string[]) =>
  [models.join(","), repeats, ids.join(","), held.join(",")].join("|");

export function newCycle(opts: {
  models: string[];
  repeats: number;
  scenarioIds: string[];
  heldoutIds: string[];
  now: string;
}): CycleState {
  return {
    version: 1,
    key: cycleKey(opts.models, opts.repeats, opts.scenarioIds, opts.heldoutIds),
    startedAt: opts.now,
    models: opts.models,
    repeats: opts.repeats,
    scenarioIds: opts.scenarioIds,
    heldoutIds: opts.heldoutIds,
    runs: Object.fromEntries(opts.models.map((m) => [m, []])),
    heldout: Object.fromEntries(opts.models.map((m) => [m, { done: [], passed: 0 }])),
    traces: Object.fromEntries(opts.models.map((m) => [m, {}])),
    days: [],
    publishedPasses: 0,
  };
}

/** Continues a stored cycle when it matches and is unfinished; otherwise starts a new one. */
export function resumeOrStart(
  stored: CycleState | null,
  opts: Parameters<typeof newCycle>[0],
): CycleState {
  const key = cycleKey(opts.models, opts.repeats, opts.scenarioIds, opts.heldoutIds);
  if (stored && stored.version === 1 && stored.key === key && !isComplete(stored)) return stored;
  return newCycle(opts);
}

export function passesDone(state: CycleState, model: string): number {
  const runs = state.runs[model] ?? [];
  let n = 0;
  for (let rep = 1; rep <= state.repeats; rep++) {
    const done = new Set(runs.filter((r) => r.repeat === rep).map((r) => r.scenarioId));
    if (state.scenarioIds.every((id) => done.has(id))) n = rep;
    else break;
  }
  return n;
}

const heldoutDone = (state: CycleState, model: string) =>
  state.heldoutIds.every((id) => state.heldout[model]?.done.includes(id));

/** Passes complete for every model: what can be published. */
export const publishablePasses = (state: CycleState) =>
  Math.min(...state.models.map((m) => passesDone(state, m)));

export const isComplete = (state: CycleState) =>
  publishablePasses(state) === state.repeats && state.models.every((m) => heldoutDone(state, m));

export type WorkItem =
  | { set: "public"; scenarioId: string; repeat: number }
  | { set: "heldout"; scenarioId: string; repeat: 1 };

/** A model's remaining work in order: pass 1, the held-out set, then the other passes. */
export function remainingWork(state: CycleState, model: string): WorkItem[] {
  const runs = state.runs[model] ?? [];
  const done = new Set(runs.map((r) => `${r.scenarioId}#${r.repeat}`));
  const pass = (rep: number): WorkItem[] =>
    state.scenarioIds
      .filter((id) => !done.has(`${id}#${rep}`))
      .map((scenarioId) => ({ set: "public", scenarioId, repeat: rep }));
  const held: WorkItem[] = state.heldoutIds
    .filter((id) => !state.heldout[model]?.done.includes(id))
    .map((scenarioId) => ({ set: "heldout", scenarioId, repeat: 1 }));
  const later = Array.from({ length: state.repeats - 1 }, (_, i) => pass(i + 2)).flat();
  return [...pass(1), ...held, ...later];
}

export function compact(r: ScenarioRun): CompactRun {
  const { model, latencyMs, firstToolMs, tokens, costUsd } = r.result;
  return { ...r, result: { model, latencyMs, firstToolMs, tokens, costUsd } };
}

/**
 * Records finished public runs. Returns the runs whose trace should be written now: a scenario's first
 * run, or its first failure when the kept trace is a pass.
 */
export function recordRuns(state: CycleState, model: string, runs: ScenarioRun[]): ScenarioRun[] {
  const toWrite: ScenarioRun[] = [];
  const list = (state.runs[model] ??= []);
  const traces = (state.traces[model] ??= {});
  for (const r of runs) {
    list.push(compact(r));
    const kept = traces[r.scenarioId];
    if (!kept || (kept.pass && !r.pass)) {
      traces[r.scenarioId] = { pass: r.pass, repeat: r.repeat };
      toWrite.push(r);
    }
  }
  return toWrite;
}

/** Records held-out runs as counts only. */
export function recordHeldout(state: CycleState, model: string, runs: ScenarioRun[]) {
  const h = (state.heldout[model] ??= { done: [], passed: 0 });
  for (const r of runs) {
    if (h.done.includes(r.scenarioId)) continue;
    h.done.push(r.scenarioId);
    if (r.pass) h.passed += 1;
  }
}

/** The runs to publish for a model: every public run up to the given pass. */
export function publishedRuns(state: CycleState, model: string, passes: number): RunLike[] {
  return (state.runs[model] ?? []).filter((r) => r.repeat <= passes);
}

export function heldoutSummary(state: CycleState, model: string) {
  const h = state.heldout[model];
  if (!h || !state.heldoutIds.length || !heldoutDone(state, model)) return null;
  const runs = h.done.length;
  return { runs, passed: h.passed, passRate: runs ? Math.round((h.passed / runs) * 1000) / 10 : 0 };
}

/** Days a full cycle needs per model at a daily token share: the schedule printed before a run. */
export function cycleDays(opts: {
  scenarios: number;
  heldout: number;
  repeats: number;
  tokensPerScenario: number;
  dailyTokens: number;
}) {
  // Mirrors runSuite: a scenario starts only while 1.3 times the mean scenario still fits today.
  const t = opts.tokensPerScenario;
  const perDay = Math.max(1, Math.floor((opts.dailyTokens - 1.3 * t) / t) + 1);
  const firstPass = Math.ceil(opts.scenarios / perDay);
  const total = Math.ceil((opts.scenarios * opts.repeats + opts.heldout) / perDay);
  return { perDay, firstPass, total };
}
