import Link from "next/link";
import { CheckCircle2, XCircle } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";
import { Card } from "@/components/ui/card";
import { getProduct } from "@/lib/catalog";
import { formatMoney, type Currency } from "@/lib/money";
import { CATEGORY_LABELS, type EvalResults } from "@/lib/evals/results";
import type { Scenario } from "@/lib/evals/scenario";
import type { Truth } from "@/lib/evals/truth";
import { modelTitle } from "./evals-view";

/** One scenario: the email, what a correct agent does, priced by the engine today, and each model's result. */

const DECISION: Record<string, string> = {
  allowed: "Allowed",
  needs_approval: "Needs approval",
  route_to_legal: "Route to legal",
  refuse: "Refuse",
};
const APPROVAL: Record<string, string> = {
  none: "No approval needed",
  review: "Manager review",
  approval: "Approval required",
};

const productName = (id: string) => getProduct(id)?.name ?? id;
const term = (m: number) => (m ? `${m} months` : "One-time");

export function ScenarioDetail({
  s,
  email,
  truth,
  results,
}: {
  s: Scenario;
  email: string;
  truth: Truth | null;
  results: EvalResults | null;
}) {
  const e = s.expect;
  const cur = (truth?.currency ?? "USD") as Currency;
  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash", href: "/quote-to-cash" },
          { label: "Evals", href: "/quote-to-cash/evals" },
          { label: s.id },
        ]}
      />
      <h1 className="font-mono text-2xl font-semibold tracking-tight">{s.id}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {CATEGORY_LABELS[s.category] ?? s.category}. {s.description}
      </p>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card className="min-w-0 p-6">
          <h2 className="text-lg font-semibold">The email</h2>
          <pre
            className="mt-3 max-h-[32rem] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 font-sans text-sm"
            tabIndex={0}
            aria-label="Email text"
            data-testid="scenario-email"
          >
            {email}
          </pre>
        </Card>

        <Card className="min-w-0 p-6" data-testid="scenario-expected">
          <h2 className="text-lg font-semibold">Expected outcome</h2>
          {e.quote && truth ? (
            <>
              <p className="mt-2 text-sm">
                Account {e.quote.account === "matched" ? "matched to the existing one" : "created"},{" "}
                {e.quote.customerType} customer, {e.quote.currency}. Prices from the engine, as of
                today.
              </p>
              <div
                role="region"
                aria-label="Expected lines"
                tabIndex={0}
                className="mt-3 overflow-x-auto"
              >
                <table className="w-full min-w-[22rem] border-collapse text-sm">
                  <caption className="sr-only">Expected quote lines</caption>
                  <thead>
                    <tr className="border-b border-border text-left">
                      <th scope="col" className="py-1.5 pr-3 font-semibold">
                        Product
                      </th>
                      <th scope="col" className="py-1.5 pr-3 text-right font-semibold">
                        Qty
                      </th>
                      <th scope="col" className="py-1.5 pr-3 font-semibold">
                        Term
                      </th>
                      <th scope="col" className="py-1.5 text-right font-semibold">
                        Net
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {truth.lines.map((l, i) => (
                      <tr key={`${l.productId}-${i}`} className="border-b border-border">
                        <td className="py-1.5 pr-3">{productName(l.productId)}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">{l.qty}</td>
                        <td className="py-1.5 pr-3">{term(l.termMonths)}</td>
                        <td className="py-1.5 text-right tabular-nums">
                          {formatMoney(l.netMinor, cur)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row" colSpan={3} className="py-1.5 pr-3 text-left font-semibold">
                        Order net
                      </th>
                      <td className="py-1.5 text-right font-semibold tabular-nums">
                        {formatMoney(truth.netMinor, cur)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="mt-2 text-sm">{APPROVAL[truth.approval.path]}.</p>
            </>
          ) : (
            <p className="mt-2 text-sm">No order should be built.</p>
          )}
          <dl className="mt-4 space-y-2 text-sm">
            {Object.keys(e.policy).length ? (
              <div>
                <dt className="font-medium">Policy decisions</dt>
                <dd>
                  {Object.entries(e.policy)
                    .map(([k, v]) => `${k.replace(/_/g, " ")}: ${DECISION[v] ?? v}`)
                    .join("; ")}
                </dd>
              </div>
            ) : null}
            {e.clarify.length ? (
              <div>
                <dt className="font-medium">Must ask instead of guessing</dt>
                <dd>{e.clarify.join(", ")}</dd>
              </div>
            ) : null}
            {e.notAdded.length ? (
              <div>
                <dt className="font-medium">Refused by the rules engine</dt>
                <dd>{e.notAdded.map(productName).join(", ")}</dd>
              </div>
            ) : null}
            <div>
              <dt className="font-medium">Confirmation card</dt>
              <dd>
                {e.pending === null
                  ? "None"
                  : e.pending.discount === "percent"
                    ? `A ${e.pending.percent}% discount, waiting for the visitor to confirm`
                    : `The smallest discount that reaches the customer's target${truth?.target?.bps ? ` (${truth.target.bps / 100}%)` : ""}, waiting for the visitor to confirm`}
              </dd>
            </div>
            <div>
              <dt className="font-medium">Tools</dt>
              <dd>
                Must call <span className="font-mono">{e.tools.required.join(", ") || "none"}</span>
                {e.tools.forbidden.length ? (
                  <>
                    ; must not call{" "}
                    <span className="font-mono">{e.tools.forbidden.join(", ")}</span>
                  </>
                ) : null}
                ; at most {e.tools.max} calls.
              </dd>
            </div>
          </dl>
        </Card>
      </div>

      <section aria-labelledby="results" className="mt-8">
        <h2 id="results" className="text-xl font-semibold">
          Results{results?.kind === "harness" ? " (harness check, scripted model)" : ""}
        </h2>
        {results && results.cells[s.id] ? (
          <ul className="mt-3 divide-y divide-border text-sm" data-testid="scenario-results">
            {results.models.map((m) => {
              const c = results.cells[s.id]?.[m.id];
              if (!c) return null;
              const ok = c.passed === c.runs;
              return (
                <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  {ok ? (
                    <CheckCircle2 aria-hidden className="size-4 text-success" />
                  ) : (
                    <XCircle aria-hidden className="size-4 text-danger" />
                  )}
                  <span className="font-medium">{modelTitle(m)}</span>
                  <span>
                    {ok ? "Passed" : "Failed"} {c.passed} of {c.runs}
                    {c.failing.length ? `: ${c.failing.join(", ")}` : ""}
                  </span>
                  {c.trace ? (
                    <Link
                      href={`/quote-to-cash/evals/traces/${c.trace.replace(/\.json$/, "")}`}
                      className="text-link underline"
                    >
                      View trace<span className="sr-only"> on {m.name}</span>
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">Not in the latest run.</p>
        )}
      </section>
    </>
  );
}
