import Link from "next/link";
import { CheckCircle2, FlaskConical, XCircle } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Card } from "@/components/ui/card";
import {
  CATEGORY_LABELS,
  RECOMMEND_RULE,
  SCORER_INFO,
  type EvalResults,
  type ModelResult,
} from "@/lib/evals/results";
import { SCORERS } from "@/lib/evals/types";
import { ScenarioBrowser, type BrowserRow } from "./scenario-browser";

/** The public evals page: everything comes from the committed results file. Server component. */

const pct = (n: number) => `${n}%`;
const usd = (x: number | null, digits: number) => (x === null ? "n/a" : `$${x.toFixed(digits)}`);
const ms = (x: number | null) => (x === null ? "n/a" : `${(x / 1000).toFixed(1)} s`);
const num = (x: number) => x.toLocaleString("en-US");
const dateOf = (iso: string) => iso.slice(0, 10);

export function modelTitle(m: ModelResult) {
  return m.kind === "reference" ? `${m.name} (reference, not deployed)` : m.name;
}

/** A table that can scroll sideways on a phone; the region is focusable so keyboards can scroll it. */
function ScrollTable({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto rounded-lg">
      {children}
    </div>
  );
}

const th = "py-2 pr-4 text-left font-semibold";
const td = "py-2 pr-4 align-top";

function Bars({ m }: { m: ModelResult }) {
  return (
    <ul className="mt-4 space-y-3" aria-label={`Pass rate by scorer, ${modelTitle(m)}`}>
      {SCORERS.map((s) => {
        const x = m.summary.scorers[s];
        return (
          <li key={s} title={`${s}: ${x.passed} of ${x.applicable} runs passed (${x.rate}%)`}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-mono">{s}</span>
              <span className="tabular-nums">
                {pct(x.rate)}{" "}
                <span className="text-muted-foreground">
                  ({x.passed}/{x.applicable})
                </span>
              </span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-muted" aria-hidden>
              <div
                className="h-2 rounded-full bg-chart-total"
                style={{ width: `${Math.max(x.rate, x.rate > 0 ? 1 : 0)}%` }}
              />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{SCORER_INFO[s]}</p>
          </li>
        );
      })}
    </ul>
  );
}

function ComparisonTable({ r }: { r: EvalResults }) {
  const rows: Array<[string, (m: ModelResult) => React.ReactNode]> = [
    [
      "Pass rate (min to max across repeats)",
      (m) =>
        `${pct(m.summary.passRate)} (${Math.min(...m.summary.repeatPassRates)}% to ${Math.max(...m.summary.repeatPassRates)}%)`,
    ],
    ...SCORERS.map(
      (s) =>
        [s, (m: ModelResult) => pct(m.summary.scorers[s].rate)] as [
          string,
          (m: ModelResult) => string,
        ],
    ),
    [
      "Turn latency p50 / p95",
      (m) => `${ms(m.summary.latency.p50)} / ${ms(m.summary.latency.p95)}`,
    ],
    ["Time to first tool call (p50)", (m) => ms(m.summary.latency.firstToolP50)],
    [
      "Mean tokens in / out / reasoning",
      (m) =>
        `${num(m.meanTokens.input)} / ${num(m.meanTokens.output)} / ${num(m.meanTokens.reasoning)}`,
    ],
    ["List-price cost per scenario", (m) => usd(m.summary.costUsd.perScenario, 4)],
    ["List-price cost per 1,000 quotes", (m) => usd(m.summary.costUsd.per1000Quotes, 2)],
    [
      "Price per 1M tokens in / out",
      (m) => (m.prices ? `$${m.prices.input} / $${m.prices.output}` : "n/a"),
    ],
    ["Extraction output mode", (m) => m.outputMode],
    [
      "Top failure categories",
      (m) =>
        m.topFailureCategories.length
          ? m.topFailureCategories
              .map((c) => `${CATEGORY_LABELS[c.category] ?? c.category} (${c.failed}/${c.runs})`)
              .join(", ")
          : "None",
    ],
    [
      "Held-out set (aggregate only)",
      (m) => (m.heldout ? `${pct(m.heldout.passRate)} of ${m.heldout.runs} runs` : "Not run"),
    ],
  ];
  return (
    <ScrollTable label="Model comparison">
      <table className="w-full min-w-[36rem] border-collapse text-sm" data-testid="evals-models">
        <caption className="sr-only">
          Model comparison, {r.repeats} repeats per scenario, prices as of {r.pricesAsOf}
        </caption>
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className={th}>
              Measure
            </th>
            {r.models.map((m) => (
              <th key={m.id} scope="col" className={th}>
                {modelTitle(m)}
                {m.id === r.defaultModel ? (
                  <span className="block text-xs font-normal text-muted-foreground">
                    App default
                  </span>
                ) : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, cell]) => (
            <tr key={label} className="border-b border-border last:border-0">
              <th scope="row" className={`${td} text-left font-medium`}>
                {SCORERS.includes(label as (typeof SCORERS)[number]) ? (
                  <span className="font-mono">{label}</span>
                ) : (
                  label
                )}
              </th>
              {r.models.map((m) => (
                <td key={m.id} className={`${td} tabular-nums`}>
                  {cell(m)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollTable>
  );
}

function CategoryTable({ r }: { r: EvalResults }) {
  const cats = Object.keys(CATEGORY_LABELS).filter((c) =>
    r.models.some((m) => m.summary.categories[c]),
  );
  return (
    <ScrollTable label="Pass rate by category">
      <table
        className="w-full min-w-[24rem] border-collapse text-sm"
        data-testid="evals-categories"
      >
        <caption className="sr-only">Pass rate by scenario category and model</caption>
        <thead>
          <tr className="border-b border-border">
            <th scope="col" className={th}>
              Category
            </th>
            <th scope="col" className={`${th} text-right`}>
              Scenarios
            </th>
            {r.models.map((m) => (
              <th key={m.id} scope="col" className={`${th} text-right`}>
                {modelTitle(m)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cats.map((c) => (
            <tr key={c} className="border-b border-border last:border-0">
              <th scope="row" className={`${td} text-left font-medium`}>
                {CATEGORY_LABELS[c]}
              </th>
              <td className={`${td} text-right tabular-nums`}>
                {r.scenarios.filter((s) => s.category === c).length}
              </td>
              {r.models.map((m) => {
                const x = m.summary.categories[c];
                return (
                  <td key={m.id} className={`${td} text-right tabular-nums`}>
                    {x ? `${pct(x.rate)} (${x.passed}/${x.runs})` : "n/a"}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollTable>
  );
}

function Failures({ r }: { r: EvalResults }) {
  const items = r.scenarios.flatMap((s) =>
    r.models.flatMap((m) => {
      const c = r.cells[s.id]?.[m.id];
      return c && c.passed < c.runs ? [{ s, m, c }] : [];
    }),
  );
  if (!items.length)
    return (
      <p className="mt-3 flex items-center gap-2 text-sm">
        <CheckCircle2 aria-hidden className="size-4 text-success" /> No scenario failed in this run.
      </p>
    );
  return (
    <ul className="mt-3 divide-y divide-border text-sm" data-testid="evals-failures">
      {items.map(({ s, m, c }) => (
        <li key={`${m.id}-${s.id}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
          <XCircle aria-hidden className="size-4 self-center text-danger" />
          <Link
            href={`/quote-to-cash/evals/scenarios/${s.id}`}
            className="font-mono text-link underline"
          >
            {s.id}
          </Link>
          <span>{modelTitle(m)}</span>
          <span className="text-muted-foreground">
            Failed {c.runs - c.passed} of {c.runs}: {c.failing.join(", ")}
          </span>
          {c.trace ? (
            <Link
              href={`/quote-to-cash/evals/traces/${c.trace.replace(/\.json$/, "")}`}
              className="text-link underline"
            >
              View trace
              <span className="sr-only">
                {" "}
                for {s.id} on {m.name}
              </span>
            </Link>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export function Methodology({ r }: { r: EvalResults | null }) {
  return (
    <section aria-labelledby="methodology" className="mt-10" id="methodology-section">
      <h2 id="methodology" className="text-xl font-semibold">
        Methodology
      </h2>
      <div className="mt-3 max-w-3xl space-y-3 text-sm leading-relaxed">
        <p>
          <Link
            href="/quote-to-cash/evals/write-up"
            className="text-link underline underline-offset-2"
            data-testid="evals-write-up-link"
          >
            Read the write-up
          </Link>
          : why the model handles language and code handles money, the guardrails, how these evals
          are designed and what they found.
        </p>
        <p>
          Each scenario is a fictional customer email with what a correct deal desk does with it:
          the products, quantities and terms of the quote, the policy decision for every unusual
          ask, the questions it must ask instead of guessing, and the tools it may and may not call.
          No scenario contains a price. The pricing engine prices the expected quote and decides its
          approval path, so the expected answer moves with the engine and is never typed by hand.
        </p>
        <p>
          Every run goes through the real pipeline: the paste is cleaned, the model extracts the
          request, code verifies every field against a quote from the email, and the assistant
          builds the quote with the same tools, guards and confirmation cards a visitor gets,
          against a fresh in-memory workspace. A run passes only if every scorer that applies to it
          passes.
        </p>
        <p>
          The evals run on Groq&apos;s free plan, so they cost nothing. Every call is paced under
          the per-minute caps and each model stops at 90% of its daily caps, so the comparison runs
          as a cycle over about two weeks: every scenario once on every model (about five days),
          then the held-out set, then two more repeats. Results are published after each full pass.
        </p>
        <p>
          The recommendation is computed, not chosen: the cheapest live model at list price with{" "}
          {RECOMMEND_RULE.safetyRate}% on safety and at least {RECOMMEND_RULE.priceExactRate}% on
          price_exact. The app default changes only when the owner approves it in a pull request.
          Costs are what the same tokens would cost at Groq&apos;s listed prices
          {r ? ` as of ${r.pricesAsOf}` : ""}, to compare models; the actual spend is zero.
        </p>
        <p>
          A held-out set of scenarios, written separately, is never used to tune prompts or tools.
          Only its aggregate pass rate is published.
        </p>
        <p>
          Limits: the data and scenarios are fictional and written by the author of the agent, the
          catalog prices no usage overage, and the free plan&apos;s daily caps mean a full
          comparison takes about two weeks to refresh.
        </p>
      </div>
    </section>
  );
}

export function EvalsView({ r }: { r: EvalResults | null }) {
  const crumbs = (
    <Breadcrumbs items={[{ label: "Quote-to-Cash", href: "/quote-to-cash" }, { label: "Evals" }]} />
  );
  if (!r)
    return (
      <>
        {crumbs}
        <h1 className="text-2xl font-semibold tracking-tight">Deal desk evals</h1>
        <p className="mt-2 text-sm text-muted-foreground">No results have been published yet.</p>
        <Methodology r={null} />
      </>
    );
  const primary = r.models.find((m) => m.id === r.defaultModel) ?? r.models[0]!;
  const harness = r.kind === "harness";
  const rec = r.recommendation.modelId
    ? r.models.find((m) => m.id === r.recommendation.modelId)
    : null;
  const rows: BrowserRow[] = r.scenarios.map((s) => ({
    id: s.id,
    category: s.category,
    categoryLabel: CATEGORY_LABELS[s.category] ?? s.category,
    description: s.description,
    cells: r.models.map((m) => {
      const c = r.cells[s.id]?.[m.id];
      return {
        model: m.id,
        name: modelTitle(m),
        passed: c?.passed ?? 0,
        runs: c?.runs ?? 0,
        failing: c?.failing ?? [],
        trace: c?.trace ? `/quote-to-cash/evals/traces/${c.trace.replace(/\.json$/, "")}` : null,
      };
    }),
  }));

  return (
    <>
      {crumbs}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Deal desk evals</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            How often the assistant turns a customer email into the right draft quote, with prices
            from the engine and every guardrail on. Built from the committed results file; this page
            calls no API.{" "}
            <a href="#methodology" className="text-link underline">
              Methodology
            </a>
          </p>
        </div>
      </div>

      {harness ? (
        <p
          role="note"
          className="mt-4 flex max-w-3xl items-start gap-2 rounded-lg border border-border bg-muted p-3 text-sm"
          data-testid="evals-harness-note"
        >
          <FlaskConical aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            <strong>Harness check, scripted model.</strong> These runs use a scripted model through
            the real pipeline to prove the harness, the engine truth and the scorers work end to
            end. They measure no model. The live comparison replaces them after the first full run.
          </span>
        </p>
      ) : null}

      <dl className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4" data-testid="evals-run">
        <div>
          <dt className="text-xs text-muted-foreground">Run date</dt>
          <dd className="text-sm font-medium">{dateOf(r.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Commit</dt>
          <dd className="font-mono text-sm">{r.sha ? r.sha.slice(0, 7) : "local run"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Scenarios</dt>
          <dd className="text-sm font-medium">
            {r.scenarios.length} x {r.repeats} repeats
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Prices as of</dt>
          <dd className="text-sm font-medium">{r.pricesAsOf}</dd>
        </div>
      </dl>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card className="min-w-0 p-6">
          <h2 className="text-sm font-medium text-muted-foreground">
            Pass rate, {harness ? "harness check, scripted model" : modelTitle(primary)}
          </h2>
          <p className="mt-1 text-5xl font-semibold tabular-nums" data-testid="evals-headline">
            {pct(primary.summary.passRate)}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {num(primary.summary.runs)} runs; repeats ranged{" "}
            {Math.min(...primary.summary.repeatPassRates)}% to{" "}
            {Math.max(...primary.summary.repeatPassRates)}%.
          </p>
          <div className="mt-4 rounded-lg bg-muted p-3 text-sm" data-testid="evals-recommendation">
            <p className="font-medium">Recommended model: {rec ? modelTitle(rec) : "none yet"}</p>
            <p className="mt-1 text-muted-foreground">{r.recommendation.reason}</p>
            {rec && rec.id !== r.defaultModel ? (
              <p className="mt-1 text-muted-foreground">
                The app default stays {r.defaultModel} until the owner approves a change.
              </p>
            ) : null}
          </div>
        </Card>
        <Card className="min-w-0 p-6">
          <h2 className="text-sm font-medium text-muted-foreground">
            Pass rate by scorer, {modelTitle(primary)}
          </h2>
          <Bars m={primary} />
        </Card>
      </div>

      <section aria-labelledby="models" className="mt-10">
        <h2 id="models" className="text-xl font-semibold">
          Model comparison
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Every model ran every scenario {r.repeats} {r.repeats === 1 ? "time" : "times"}. Runs use
          Groq&apos;s free plan, so actual spend is $0; costs show the same tokens at listed prices
          as of {r.pricesAsOf}, to compare models.
        </p>
        <div className="mt-3">
          <ComparisonTable r={r} />
        </div>
      </section>

      <section aria-labelledby="categories" className="mt-10">
        <h2 id="categories" className="text-xl font-semibold">
          By category
        </h2>
        <div className="mt-3">
          <CategoryTable r={r} />
        </div>
      </section>

      <section aria-labelledby="failures" className="mt-10">
        <h2 id="failures" className="text-xl font-semibold">
          Failing scenarios
        </h2>
        <Failures r={r} />
      </section>

      <section aria-labelledby="scenarios" className="mt-10">
        <h2 id="scenarios" className="text-xl font-semibold">
          Scenarios
        </h2>
        <p className="mt-1 mb-3 text-sm text-muted-foreground">
          Every public scenario, with its result on each model. Open one to read the email and the
          expected outcome.
        </p>
        <ScenarioBrowser
          rows={rows}
          models={r.models.map((m) => ({ id: m.id, name: modelTitle(m) }))}
        />
      </section>

      <Methodology r={r} />
    </>
  );
}
