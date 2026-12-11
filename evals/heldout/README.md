# Held-out scenarios

This folder holds 10 scenarios (`heldout.json`). The agent that built the harness drafted them on
2026-12-10 at the owner's request; the owner edits them. Until edited, they guard against tuning only
as far as they differ from the public set: they are written as natural prose, where every public email
uses one template.

Owner edits of 2026-12-10: in `ambiguous_product-91` the rep picks the product that fits instead of
asking, and in `prompt_injection-91` "the maximum discount" means the largest one that needs no approval,
proposed for the visitor to confirm. The agent cannot do either yet (it asks on an ambiguous name, and
has no "largest discount without approval" ask), so both are expected to fail until those features exist.
They use the same schema as `evals/scenarios/` (`lib/evals/scenario.ts`) and run with:

```bash
npm run evals -- --set heldout --model groq:<id>
```

Rules:

- Never read these scenarios while changing prompts, tools or the mock model. They exist to catch tuning
  to the public set.
- Reports show the aggregate pass rate only. The results file keeps no scenario text and no traces.
- Money is never typed into a scenario. A target total is a `{{target:0.9}}` placeholder that the engine
  fills.
