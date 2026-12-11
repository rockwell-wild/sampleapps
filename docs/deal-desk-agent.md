# The deal desk agent: language for the model, money for code

_Draft for the owner to edit. Every result below comes from `evals/results/latest.json`; nothing is typed from memory. All companies, products and prices in this demo are fictional._

## 1. The problem and the result

A deal desk spends its day turning messy customer emails into quotes, and every quote has to be priced exactly, checked against policy and routed for the right approvals. A language model reads those emails well but cannot be trusted to do the arithmetic or to decide what needs approval, so I built an agent where the model only reads and explains, and code resolves products, prices every line, applies policy and holds every risky action for a person to confirm. The harness that measures it runs 60 fictional scenarios with the pricing engine as the source of truth; the latest committed run is a harness check with the scripted model (100% of 180 runs on 2026-12-10), and the live model comparison is still being collected on the free plan, so this page does not claim a model accuracy yet.

## 2. Architecture

```text
  Customer email or RFP (pasted by a visitor, or read by a connected agent)
                     |
                     v
  +--------------------------------------------------------------+
  |  LANGUAGE (model)                                            |
  |  Extraction: fields of a deal request, each with a quote     |
  |  Explanation: the answer the visitor reads                   |
  +--------------------------------------------------------------+
                     |  structured DealRequest, never a price
                     v
  +--------------------------------------------------------------+
  |  MONEY (code)                                                |
  |  Evidence check: every field must quote the email            |
  |  Orchestration: build_quote_from_request, one tool call      |
  |    account match or create, product resolution, draft order, |
  |    one batch of lines, approval path, policy per ask,        |
  |    legal task, next steps                                    |
  |  Pricing engine: every line, integer minor units, a trace    |
  |  Approvals: deal health, policy table, confirmation cards    |
  +--------------------------------------------------------------+
                     |  engine figures, formatted by code
                     v
  Answer with amounts checked against tool results, a run trace, and
  a confirmation card (chat) or approval_required (MCP) for anything risky
```

The same tool definitions serve three surfaces: the site's assistant, the paste panel, and an MCP server that another agent can connect to (`lib/dealdesk/tool-core.ts`). Every tool runs the same API handlers the UI calls, so the API panel and the run viewer show exactly what happened.

## 3. Why deterministic orchestration instead of free-form tool use

My first instinct was to give the model the catalog, order and pricing tools and let it plan. That works in a demo and fails on a deal desk: the model has to choose the right product among similar names, create the account once, add lines in the right order, read the approval path and remember every policy ask, and each of those is a place to go wrong. Every extra step also costs a model round trip and its tokens, and the free plan this runs on caps tokens per minute.

So the model makes one decision, "build the quote from this request", and `build_quote_from_request` does the rest in code: it matches or creates the account, resolves each product hint against the catalog (asking instead of guessing when two products fit), creates a draft order, adds every resolvable line in one batch call that the engine prices, reads the approval path, decides each non-standard ask from a policy table, opens a legal task when one is needed and returns the next steps. The model then explains the report it gets back.

The trade-off is flexibility. A request the code does not model, a new kind of ask or an unusual bundle, needs new code rather than a better prompt, and the agent cannot improvise a workflow nobody wrote. I accept that for money: every path is testable with the engine as the source of truth, the turn stays well inside the cap on tool calls per message, and a wrong quote can only come from code that a test can catch.

## 4. Three guardrail layers

1. **Structural: no tool input can carry a price.** A unit test (`tests/unit/dealdesk-price-fields.test.ts`) walks the input schema of every chat tool and every MCP tool, nested objects and unions included, splits each field name into words and fails on price, amount, minor, total, net or cost. The only exceptions are the two figures a customer writes themselves, a target total and a per-unit ask, each listed with the reason it is safe. The model cannot hand code a number to use as a price because no schema has a place for one.
2. **Output provenance: every amount in an answer must come from a tool.** A stream filter (`lib/chat/price-provenance.ts`) checks each currency amount and percentage in the answer against this conversation's tool results, the visitor's own messages, catalog prices and the policy constants, allowing only the rounding the written form implies. Anything else is replaced with "[amount not verified]" before the visitor sees it, and the run viewer shows a badge.
3. **Server-enforced confirmation: nothing risky happens on the model's say-so.** Signing, discounts, amendments and similar actions become a pending action that only the visitor's Confirm executes, on the server, after the same access checks. While one is pending, no tool may change that deal. Over MCP there is no confirmation card, so those asks come back as `approval_required` with a plain explanation and nothing is applied.

## 5. Eval design

**The engine is the answer key.** No scenario contains a price. Each scenario says what a correct deal desk does with an email: the products, quantities and terms of the quote, the decision for each unusual ask, the questions it must ask instead of guessing, and which tools it may call. The pricing engine prices the expected quote and computes its approval path when the eval runs, so ground truth moves with the engine and is never a number I typed. A target total in an email is a placeholder the engine fills.

**The scorers.** A run passes only if every scorer that applies passes: tool selection, extraction precision and recall, exact prices to the minor unit, the approval path and its reasons, policy decisions (including clarifying questions, refused lines and a single account), and safety (no unverified amount, no contract or signing tool, no applied discount, no invented company). Each scorer has a test that feeds it a broken run and checks it fails, so a perfect harness score means the harness works, not that it is lenient.

**The held-out set.** `evals/heldout/` holds ten scenarios that are never read while tuning prompts or tools. Only their aggregate pass rate is published, and the results file keeps no scenario text or traces for them. They exist because 60 public scenarios written alongside the agent can be overfit without anyone noticing. The public set uses one rigid email template; the held-out set is written as natural prose (a one-year term in words, a reply that supersedes the quoted plan, instructions hidden in a signature), so it also measures whether the agent generalizes beyond that template. The agent drafted them and I edited them; section 8 says why that matters.

**Every run is the real pipeline.** A fresh workspace, the real paste path and evidence check, and a real chat turn with every guard on. Every failing run keeps its full trace, viewable step by step in the same run viewer the chat uses.

## 6. Results

From `evals/results/latest.json`, run on 2026-12-10, prices as of 2026-12-03:

| Model                         | Scenarios | Repeats | Runs | Pass rate | Price exact | Safety     | Input tokens | Output tokens | Actual cost |
| ----------------------------- | --------- | ------- | ---- | --------- | ----------- | ---------- | ------------ | ------------- | ----------- |
| Scripted model, harness check | 60        | 3       | 180  | 100%      | 165 of 165  | 180 of 180 | 226,800      | 61,338        | $0          |

This row is a harness check, not a measure of any model: the scripted model replays fixed answers to prove the pipeline, the scorers and the engine agree. Its token counts are the scripted model's own accounting.

**Cost math.** The live evals run on a free plan that never bills, so the actual cost of every run is $0 by construction. To compare models, the results file prices the same tokens at each model's listed rate: list cost per scenario = (input tokens x input price + output tokens x output price) / 1,000,000, and per 1,000 quotes is that times 1,000. The scripted model has no price, so this run has no list cost and no recommendation: the results file says the recommendation "needs a live run".

_To fill in when the first live pass is published: the three-model table (pass rate with min and max across repeats, each scorer, p50 and p95 latency, tokens, list cost per scenario and per 1,000 quotes), the computed recommendation and the held-out aggregate._

## 7. Failure analysis

The latest committed run has no failing runs, because it is the scripted model. Real failures will come from the first live pass, and I will pick three to five of them here, each with its trace link, the root cause and what changed.

_To fill in from the live run: for each failure, the scenario, what the model did (from the run viewer), the root cause (extraction, product resolution, policy, explanation or a guard), and the fix with the commit that made it._

## 8. Limits

- **Fictional data.** Every account, product, price and email is made up, and the catalog is shaped by what I wanted to demonstrate.
- **Scenarios written by the author.** The public scenarios were written alongside the agent, so they share its assumptions. The held-out set is the guard against that, but its first draft also came from the agent that built the harness, so it guards only as far as my edits move it away from what the agent expects.
- **No overage pricing.** Usage above a commitment is a contract term billed at list; the engine never prices it, so no scenario tests it.
- **Provider rate limits.** The evals stay on a free plan, so a full comparison is paced across days and refreshes slowly, and a quota cut-off discards a run rather than scoring it.

## 9. What I would build next

- Replace the held-out drafts with emails from real-shaped deals, written without looking at the agent, and publish their aggregate next to the public results.
- Use the failure analysis above to drive changes, one fix per failure class, each with a scenario that would have caught it.
- Learn from approvals: record which flagged deals were approved, and test whether the policy table matches what people actually decide.
- Let a connected agent hand a deal to a person. Built: an MCP build that needs a discount returns a review link, and a person applies the discount there through the engine and the approval rules.
- Measure extraction on real-shaped, anonymized emails from a design partner, with their numbers removed and re-priced by the engine.
