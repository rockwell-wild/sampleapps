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

Full architecture, pricing and rules engine docs arrive in the final milestone.
