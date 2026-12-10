# Held-out scenarios

This folder is for 10 scenarios written by the repository owner, not by the agent that built the harness.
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
