# Sample apps

Public portfolio of working sample apps. **All data is fictional.** Not affiliated with any employer or vendor.

- `/` landing page with a card per app
- `/quote-to-cash` quote-to-cash demo (in progress)
- `/family-tree` privacy-first family tree (in progress, fully client-side)

## Local setup

```bash
npm install
cp .env.example .env.local   # or: vercel env pull .env.local
npm run dev
```

Local dev and tests use an in-memory store and rate limiter (`ALLOW_MEMORY_STORE=1`, implied outside production). In production the API **fails closed** unless Upstash Redis is configured or `ALLOW_MEMORY_STORE=1` is set explicitly.

## Scripts

| Script              | Purpose                                                         |
| ------------------- | --------------------------------------------------------------- |
| `npm run typecheck` | `tsc --noEmit`, strict                                          |
| `npm run lint`      | ESLint                                                          |
| `npm test`          | Vitest unit tests                                               |
| `npm run e2e`       | Builds, starts the app, runs Playwright (incl. axe a11y checks) |

## Environment variables

See `.env.example`. Secrets are server-only and never logged. `GROQ_API_KEY` is read only by the chat route (milestone 7).

## Architecture (milestone 1)

- `proxy.ts` stamps `x-request-id` and mints an HMAC-signed anonymous session cookie for `/api/*` and `/quote-to-cash/*` (never `/family-tree`).
- `lib/api/endpoint.ts`: `defineEndpoint` + `toRoute`. Every API route gets per-IP and per-session rate limits, body-size limits, strict zod validation, and structured errors. `invoke` runs the same handler in-process (used by the chatbot later) and emits the same log event.
- `lib/api/client.ts`: the single UI fetch wrapper; records every call in the API log store for the developer panel.
- `lib/store`: Upstash Redis or in-memory. `lib/rate-limit`: Upstash sliding window or in-memory, centralized policies in `policies.ts`.
- `lib/rng`: seeded deterministic RNG.

## Pricing engine (`lib/pricing`)

Pure and deterministic: no I/O, no clock (`asOf` is injected), no floats. Money is integer minor units, percentages are integer basis points, rounding is half away from zero via exact BigInt math (`lib/money`).

Pipeline, each step recorded in the trace (applied or skipped, with a reason):

`list` > option adders > `ramp` or `uplift` > `volume` tier > `promotions` > **net** > `rebate` > effective net

- **Volume tiers** are "all units": the qualifying tier discounts the whole line, based on committed quantity.
- **Promotions** are date-windowed (inclusive) with eligibility (min qty, min term, customer type) and compound sequentially on the running total. Ineligible promotions appear in the trace with the reason.
- **Rebates** are post-sale: net is unchanged, the effective net is shown. The threshold is inclusive and the rebate applies to the whole net (a cliff, covered by tests).
- **Ramp** (quantity or price per contract year) and **uplift** (percent per renewal, cumulative cap) produce a yearly schedule; net is allocated across years with largest remainder so the parts sum exactly.
- Margin is reported at every step against total cost.
- Catalog prices are USD and converted to the account currency at fixed demo rates (`DEMO_FX_BPS`).

The same `priceLine` runs in the browser for instant feedback and on the server (`POST /api/v1/pricing/quote`, order lines) as the authoritative price.

## Rules engine (`lib/rules`)

Configurations are declarative JSON (zod-validated), evaluated by a pure function `evaluate(model, selection, qty)`.

Rule types: `requires`, `excludes`, `requiredIf`, `qty` (min/max, optionally conditional), `group` (min/max of a set, optionally conditional), `includes` (auto-select and waive price). Conditions combine `opt`, `all`, `any`, `not`.

The result lists violations and a per-option state. An unselected option is **disabled** when selecting it would introduce a new `requires`, `excludes` or group-max violation, and the state carries the human-readable reasons shown in the UI.

## API (milestone 2)

`/api/v1/accounts` (list, create, get, `PATCH` with optional `rev` check, regenerate), `/api/v1/catalog/products`, `/api/v1/pricing/quote`, `/api/v1/orders` (+ lines). Records live per session in Redis with a sliding 24h TTL and a 200-record cap.
