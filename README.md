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

## 3D configurator (`lib/desk`, `components/q2c/desk`)

The Altis desk uses the same rules engine and pricing engine as every other product. `buildDesk(selection)` is a pure function that turns the selection into a parts list (boxes and cylinders, in metres). Two renderers consume it:

- `desk-canvas.tsx`: React Three Fiber and drei, procedural geometry only (no model, texture or HDR files, no external requests). `frameloop="demand"`, so it renders only when an option, camera preset or orbit gesture changes. There is no auto-rotation.
- `desk-static.tsx`: an SVG front elevation drawn from the same parts, so the two views cannot disagree.

`desk-viewer.tsx` picks the renderer. The three.js bundle is lazy-loaded (`React.lazy`) and only fetched on the desk page, and only when the 3D view is shown. The static view is used while the bundle loads, when WebGL is unavailable or the scene fails, and by default under `prefers-reduced-motion` (with an "Show interactive 3D view" opt-in). The canvas is `aria-hidden`; assistive tech gets a live text description, and camera angles are keyboard-operable buttons.

Price and model update in the same React render because both derive from one `selection` state.

## Contracts and the redline editor (`lib/contracts`, `lib/editor`, `components/q2c/contract`)

**Generation.** `generateContractDoc` turns an account and order into one ProseMirror document: a Master Services Agreement built from the clause library (`lib/contracts/clauses.ts`, `{{variables}}` for payment terms, term length, governing law placeholder, limitation of liability) followed by an Order Form with a table of every line (configuration summary, term, ramp or uplift schedule, net price). Variables resolve strictly: a missing or empty one throws instead of printing a blank.

**State machine** (`lib/contracts/state.ts`): Draft > In Review > Approved > Signed > Active. Draft and In Review are editable. Approval is refused while tracked changes are pending. Approved is read-only (reopen to edit). Signed and Active are reached only by signing (milestone 5), after which editing is locked for good. The server enforces all of this, not just the UI.

**Editor.** Raw ProseMirror with `@handlewithcare/prosemirror-suggest-changes` (MIT, pinned to an exact version) for tracked insertions, deletions and formatting changes, including block-level changes (split or join paragraphs, rows, list items). The library's marks carry only an id, so `lib/editor/changes.ts` adds attribution: a custom id generator records who and when in a side table that is saved with the contract and pruned to live changes. Comments are a separate `comment` mark whose thread lives in the contract record. Redlines render as underlined insertions and struck deletions; hover shows `author, time`. Sidebar cards are aligned to the changed text and re-laid out when any card changes height.

**Headless edits.** The same schema and change logic run on the server without a DOM (`suggestReplace`, `resolveChange`), which is how the chatbot (milestone 7) applies "a text edit as a tracked suggestion" through `POST /api/v1/contracts/:id/suggestions`. Attribution is `Assistant` there and `You` for UI edits.

**Versions.** Every save is a new version with an immutable snapshot (stored as its own record so a contract never grows unbounded). A no-op save creates nothing. The diff compares the accepted-view text of any two versions, word by word.

**Safety.** The schema has no link or image nodes, so a document cannot carry URLs or remote content. Server-side `parseDoc` rejects anything outside the schema, saves are capped at 256 KB and 20 versions, and `rev` checks prevent lost updates.

**Intentionally simplified.** One reviewer identity ("You"), no real-time collaboration, no table-structure tracking beyond what the library provides, and the diff is plain text (no formatting diff).

## Signing, assets and amendments (`lib/signing`, `lib/assets`, `lib/amendments`)

**Click to sign.** Only an Approved contract with no pending tracked changes can be signed. The modal shows the typed-name signature, an explicit consent checkbox, the timestamp, and an audit block: a fictional IP (always an RFC 5737 documentation address), a fictional user agent, and the **SHA-256 of the canonical JSON of the final document** (`lib/hash.ts`: sorted keys, so equal documents always hash the same). The browser computes the hash for display; the server recomputes it and refuses the signature (409 `hash_mismatch`) if it differs, so a signer can only sign what they saw. Nothing about the visitor's device is recorded. On signature the contract becomes Active (history records Signed then Active), the order becomes Active, and one asset per line is created with a snapshot of the configuration and the full price trace. The document is locked from then on, enforced on the server.

**Audit trail.** Every contract keeps an ordered audit log: creation, each saved version, suggestions, accepted or rejected changes, status changes, signature and activation.

**Assets** are "what has been sold": product, configuration snapshot, quantity, term start and end, full-term net price, status, and a revision history of every amendment that touched them.

**Amendments** start from an active contract and come in two modes, both reviewed and signed with the same flow as any contract:

- _Contract terms_: the amendment contract starts as an exact copy of the signed document, so every edit is a redline against it. The signed original never changes.
- _Line items_: add, remove, change quantity, upgrade configuration, with co-term. The pure engine `computeDelta` prices each change and returns a delta grouped as added, removed and changed.

Proration rules (all integer math, rounded half away from zero, days not months):

- remove, change quantity or upgrade a recurring asset: `(new full-term net - old full-term net) x remainingDays / termDays`, so only the unexpired part of the term is charged or credited;
- add with co-term: the 12-month net of the new item `x remainingDays / 365`, ending with the latest recurring end date on the contract;
- add without co-term: the full new-term net;
- hardware is never prorated: it can be added or increased, not removed.

The amendment document is generated from the delta, then reviewed, approved and signed. On signature the plan produced alongside the delta is applied to the ledger (no repricing), and the amendment links to its parent contract.

**Sample history.** The first time the Account page creates your account it also seeds a prior customer: an Active contract that started five months ago with a platform subscription, analytics seats, a renewal-uplift license and hardware, all with assets. Amendments on it show real proration without any setup. Reset demo clears everything and reseeds.

**Related records** link Account, Orders, Contracts, Assets and Amendments in every direction (`GET /api/v1/related`).

**Known simplification.** Signing writes several records in sequence rather than in one transaction (the contract record is written last). Production would use a Redis `MULTI` transaction.

## API call panel (`lib/api/log-*`, `components/q2c/api-panel`)

A developer panel that shows every API call as it happens: method, path, status (with a word, not just a colour), total latency, server handler time, source (UI or Chatbot), and request and response JSON with syntax highlighting. Each call has "Copy as cURL".

**How calls get into the log**

- UI calls all go through one fetch wrapper (`apiFetch`). It stamps a client request id, which the server echoes back in `x-request-id` (the logged id is the server's, so server and client logs correlate), and reads the server handler time from the `Server-Timing` response header.
- Server-initiated calls (the chatbot's tools, milestone 7) run the same handlers in-process through `invoke()`, which returns the same event shape. The chat stream hands those events to the browser, which pushes them into the log with `source: "chatbot"`. Nothing special is needed on the panel side.
- Bodies over 64 KB are replaced by a small marker with a preview, and the log is a 300-entry ring buffer.

**Controls.** Starts minimized to a tab with a call counter. Dock bottom or right, resize by dragging or with the keyboard (the handle is a focusable `separator`: arrows, Shift for big steps, Home and End), filter by source, status class and path, clear, minimize. The page reserves space for the docked panel so it never covers content. Dock and size are remembered in `localStorage`; the calls themselves are never stored.

**Pop-out.** "Pop out" opens `/api-panel` with `window.open`. The two windows stay in sync over a same-origin `BroadcastChannel` (`q2c-api-log`): the pop-out asks for a snapshot on open, then every event streams live, and Clear works in both directions. Every message is validated with zod and bodies are re-clipped on receipt. If the browser blocks the pop-up, the panel stays docked and says why. Closing the pop-out re-docks the panel.

**Float on top.** Where `documentPictureInPicture` exists (Chromium), a second button renders the panel into a Document Picture-in-Picture window that stays above other windows. It is feature-detected, so other browsers simply do not see the button. The PiP window shares the page's JavaScript context, so it needs no channel; the app's styles are copied into it.

**Copy as cURL** builds a runnable command with the method, URL, headers and body, single-quote-escaped. The session cookie is `httpOnly` and unreadable by script, so it is a placeholder to fill in.
