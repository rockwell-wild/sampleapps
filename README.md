# Sample apps

Public portfolio of working sample apps. **All data is fictional.** Not affiliated with any employer or vendor.

- `/` landing page with a card per app
- `/tour` guided tour: the main path of each app in under 10 minutes
- `/quote-to-cash` quote-to-cash demo: pricing and rules engines, 3D configurator, contract redlines, signing, amendments, API panel, assistant
- `/family-tree` privacy-first family tree, fully client-side

Each app has an **About this app** drawer with an architecture diagram, the stack and why, and what is simplified.

## What to look at in 5 minutes

Everything is fictional and each visitor gets their own session, so click freely. Settings also has Devices: share a workspace with a code or QR so a phone and a laptop (or two people, each with their own Run as) work on the same records and notes, live. Reset to blank is under Settings in Quote-to-Cash, and Refresh in the top bar reloads the records on screen. Three paths, in order of how much they show:

![The golden path: account, proposal order, desk configurator with room scenes, deal health, customer view, CRM sync, contract](docs/media/golden-path.gif)

<p>
<img src="docs/media/desk-office.png" alt="Altis desk in the home office scene with chair, mat and itemized price" width="49%">
<img src="docs/media/deal-health.png" alt="Deal health slider showing margin and the approval path" width="49%">
<img src="docs/media/customer-view.png" alt="Customer view of the proposal with the desk picture" width="49%">
<img src="docs/media/crm-sync.png" alt="CRM and ERP payload preview on an order" width="49%">
<img src="docs/media/overview.png" alt="The Overview dashboard with metrics, a gauge and charts" width="49%">
<img src="docs/media/report-builder.png" alt="The report builder with a summary report and a funnel chart" width="49%">
<img src="docs/media/admin-workflows.png" alt="The admin workflow builder" width="49%">
<img src="docs/media/access.png" alt="Admin page for profiles, people and permission sets" width="49%">
<img src="docs/media/my-orders.png" alt="Orders list run as a sales rep, showing the Owner column, My orders and the Run as banner" width="49%">
<img src="docs/media/pricing-sheet.png" alt="The pricing sheet with a bundle group and the desk's options open under the line" width="49%">
<img src="docs/media/devices.png" alt="Settings, Devices: a one-time join code and QR for a second device" width="49%">
<img src="docs/media/overview-mobile.png" alt="The Overview dashboard on a phone" width="24%">
</p>

Regenerate these with `npm run media` (Playwright plus ffmpeg).

1. **A price trace.** Open **Catalog** (`/quote-to-cash/catalog`), open the flagship **Altis Standing Desk**, start from a pre-built configuration (Starter, Home office, Studio, Executive) and change it: monitors, cable tray, built-in power, drawer, a backboard and its light (switch it on and off in the 3D view), colors. Then change the quantity and read the trace under the price, and take the recommended chair and desk mat as a bundle. _Proves:_ pricing is a pure, deterministic engine in exact integer math where every step (list, tier, promotion, rebate, discount) is shown as applied or skipped with the reason, and the rules engine explains why an option is unavailable.
2. **Redline, then sign.** On an order with a line choose **Generate contract**, edit a clause so it appears as a tracked change, **Send for review**, approve, then **Sign** and **Sign contract** in the dialog (draw or type). _Proves:_ a server-enforced state machine (Draft, In Review, Approved, Signed), reviewer links under their own names, and a signature that stores the hash of exactly what the signer saw and refuses if the document changed.
3. **An amendment with proration.** Open a signed contract from **Contracts** (`/quote-to-cash/contracts`), choose **Amend**, then **Start amendment**, change a quantity or upgrade an item, and read the prorated delta before signing. _Proves:_ mid-term changes are priced for the remaining term in the order's own currency, signing updates the assets, and the revision history is kept.

The catalog also has **Ashgrove**, a fictional AI platform line: token blocks of 10 million tokens with an edition, a model tier, dedicated capacity and data controls governed by rules, a three-year committed capacity ramp with a spend rebate, assistant seats with a new-customer promotion, and an evaluation sprint. Search finds them by the words buyers use (tokens, LLM, model, AI platform, copilot). Usage above a commitment is a contract term billed at list, never priced by the engine.

The flow is order first: **Account**, start an order (a proposal, nothing configured yet), **Configure** products into the order's cart, **Price** and adjust them in the cart (everything configured is already there), **Finalize** the order, then generate a proposal (printable quote) or a contract (master agreement with order form, which creates the contract record). A contract needs approval before signing when it is $100,000 or more, any line is discounted 10% or more, a discount was approved on the order, or it is an amendment. Otherwise it can go to review or straight to signature. The one recommended next action is highlighted; turn that off under Settings, Guided path.

Around that spine:

- **Desk configurator.** Four builds, colour swatches, a backboard light preview, a Background picker (Light, Dark, Home office, Bedroom rooms built from the same parts data as the desk), chair and mat that appear in the scene when ticked, an itemized price under the total, **Download image** for a PNG of the current view, and **3D model (.glb)** and **AR file (.usdz)** exports of the configured desk (the USDZ opens in AR on iPhone and iPad).
- **Every list sorts, filters and groups.** Click a header to sort; Filters narrows by any column with a handful of values (on top of search and the status chips); Group by collapses rows under a header with counts. For example, on Assets choose Active, then group by Account. Views, including grouping and filters, can be saved. The catalog has the same controls for its cards.
- **Admin.** The Admin link (bottom of the sidebar) is the configuration side. **Object Manager** creates custom objects with typed fields (text, number, currency, date, checkbox, picklist, email, URL, lookup to an account), reorderable by dragging; each gets a list page with the same sort, filter and group controls, record pages, a REST API (`/api/v1/objects`) and a sidebar tab. **Navigation** reorders the sidebar by drag and drop, hides items and renames them.
- **Workflow builder.** Admin, Workflows is a drag and drop canvas: drag a trigger (a contract is signed, an obligation changes, a custom record is created or updated), conditions and actions (create a task or obligation, set a field on the record, send a webhook) onto it, reorder them, and try it with sample values before saving. Workflows run for real on the same engine as the Obligations flows, and every run is logged.
- **Reports and dashboards.** The Overview is a dashboard (Sales overview, Contracts and renewals; copy one to make your own). Components are metrics, gauges, bars, columns, lines, donuts, funnels and tables, each fed by a **report**, and the whole page is one API call. Dashboard filters (industry, account, date range) narrow every component that has the field, bars and slices drill into the records behind them, and Refresh stamps "As of". **Reports** has 19 standard reports and a CRM style report builder: pick a report type (orders, lines, contracts, amendments, assets, accounts, obligations, or any custom object), choose Tabular, Summary (up to two groupings, subtotals, optional records under each group) or Matrix (rows by columns with totals), add filters with all/any logic and a date range, add measures (count, sum, average, min, max, weighted discount and margin), chart it, save it, export CSV or Excel, and add it to a dashboard.
- **Profiles, permission sets and Run as.** Five profiles (System Administrator, Sales Manager, Sales Rep, Customer Support, Read Only) plus permission sets you define under Admin, Profiles and permission sets. **Run as** in the top bar switches who you are. Permissions are object by action (read, create, edit, delete) plus approve, export, recycle bin and setup, and they are enforced on every API endpoint, so the UI, the assistant and direct API calls are all refused the same way, with a reason. Search, related lists, reports and dashboards drop to what the profile may read. **Ownership:** Run as picks a named person (two reps, a manager, support, read only, an admin). Records are stamped with their owner, everyone can read everything, and only the owner, a manager or an administrator can change a record; lists have an Owner column and a "My orders" toggle, and reports can group by owner or run for just your records. Managers and administrators can change an owner from the record (an account can take its orders and contracts along), and the assistant can too. _Proves:_ authorization lives in the API layer, fail closed, with a test that every endpoint has a rule.
- **Order rail.** While configuring for an order, a sticky bar shows its number, stage, lines and total with a link back.
- **Deal health.** A what-if slider on the order: net, margin and the approval path at a discount, applied to every line only when you choose.
- **Customer view.** `/orders/:id/proposal` is the proposal as the customer sees it, with the desk picture; **Accept and continue** creates the contract, **Request changes** creates a task. Per-session preview, not a public link. The quote, proposal and contract share one letterhead and seller; the contract ends with an execution block for both parties.
- **CRM and ERP sync.** `GET/POST /api/v1/orders/:id/sync` previews a CRM opportunity and an ERP sales order, shows how a real integration would authenticate, and sends them to the demo webhook inbox.
- **Assistant.** `build_desk_setup` adds a desk with the optional chair and mat in one batch and `check_deal_health` reads the margin and approval path. Neither signs, discounts or amends; those stay confirmation cards.
- **Quote from email or RFP.** Paste a customer email into the assistant (or from the Orders list). Code keeps only the facts a quote from the email backs, you review and edit them, and the assistant builds a draft order in one call from that reviewed request, never from the email: products resolved against the catalog, prices from the engine, approval flags, and a policy decision for every ask (legal, approval or refused). A discount ask becomes the usual confirmation card in that same call, made by code rather than by a second model step; a target total becomes the smallest discount the engine confirms. That build turn sends a short prompt and only two tools, about 1,540 tokens per step instead of about 4,060, so more of it fits Groq's free plan. Any amount in an answer that no tool returned is replaced with "[amount not verified]". _Proves:_ the model handles language and code handles money, with tests that walk every tool schema for price fields.
- **Run viewer.** Every assistant reply ends with one quiet line, such as "4 tool calls · 3,210 tokens · $0.0011 estimated · 2.4 s", and a **View run** link. The run page shows each model step with its tokens and estimated cost, each tool call with its arguments and result, the API calls it made (with Copy as cURL), and guardrail badges: amount not verified, injection detected, waiting for confirmation, policy refusal. Runs are kept with the session's conversation, 200 KB at most, and never include the system prompt. _Proves:_ every reply can be audited down to the API call, and the cost is computed by code.
- **Evals for the deal desk.** 60 fictional scenarios (messy threads, ambiguous products, rule violations, target totals, prompt injection, EUR, GBP and JPY) run through the real chat pipeline and are scored on tool choice, extraction precision and recall, exact engine prices, approval, policy and safety. Ground truth comes from the pricing engine, never from typed numbers. A scripted-model run blocks every PR; a live smoke runs on an agent change when a PR gets the `live-smoke` label; three models run every scenario three times as a daily cycle that stays on Groq's free plan (paced calls, a per-model daily share, about five days to first results), so the evals cost nothing. A public page at `/quote-to-cash/evals` shows the comparison, the computed model recommendation, every scenario and the trace of every failure in the same run viewer, rendered from committed results. A write-up at `/quote-to-cash/evals/write-up` (`docs/deal-desk-agent.md`) explains the design, the guardrails, the eval method and the limits. _Proves:_ the agent is measured, and the scorers are tested to fail.
- **MCP server.** `/api/mcp` serves the deal desk to any MCP client over Streamable HTTP: nine tools (`search_catalog`, `get_product`, `configure_product`, `price_line`, `find_or_create_account`, `build_quote_from_request`, `get_order`, `explain_line_price`, `check_deal_health`) defined once in `lib/dealdesk/tool-core.ts` and shared with the chat, so the two cannot drift. The connecting agent's own model reads the email and sends a structured request; the server calls no model, so it adds no model cost. Each connection gets its own seeded workspace for 24 hours. Nothing signs, amends, deletes or applies a discount: those asks come back as `approval_required` with the reason and a review link, where a person sees the engine preview and applies the discount through the approval rules. See [Connect an agent](#connect-an-agent). _Proves:_ the same guarded API serves a UI, a chatbot and other people's agents.
- **Assistant on reports and objects.** Ask for "closed won by industry" or "orders by stage as a matrix" and the assistant builds the report from a compact spec (source, groupings, measures, filters), runs it through the same validation and engine as the builder, shows the totals and top groups, and saves it or pins it to a dashboard on request. It can also create a custom object and add records to it. Neither path creates anything outside the per-session caps.

Paths are relative to the live site, <https://sampleapps.vercel.app>, or to `http://localhost:3000` when running locally. The **Guided tour** at `/tour` walks the same ground in under ten minutes, and the assistant (top bar) calls the same API handlers the UI does, which the API panel shows live. The API is described in OpenAPI 3.1 at `/openapi.json`, generated from the same schemas the handlers validate with.

## Connect an agent

The MCP endpoint is `https://sampleapps.vercel.app/api/mcp` (or `http://localhost:3000/api/mcp` locally). It needs no key: each connection gets an anonymous workspace with the example data, kept for 24 hours.

**Claude Code:**

```bash
claude mcp add --transport http deal-desk https://sampleapps.vercel.app/api/mcp
```

Check it with `claude mcp list`, then ask, for example: "Quote this email with the deal desk tools", followed by a pasted customer email.

**Claude Desktop:** open Customize, Connectors, choose **Add custom connector**, name it Deal desk and enter `https://sampleapps.vercel.app/api/mcp` as the URL, with no sign-in. Remote servers are added there, not in `claude_desktop_config.json`. Desktop connects from Anthropic's servers, so the URL must be public: a local server is reachable from Claude Code only.

What to expect: the agent reads the email itself and calls `build_quote_from_request` with the customer, the products in their words, any discount ask and any non-standard terms. The server resolves the account (a close spelling such as "Halden Frieght" finds the existing account and says so; two equally close names stop the build and ask) and products, prices every line with the engine and returns the draft order, lines that need a decision, the approval path and a policy decision for each ask. A discount or approval ask comes back as `approval_required` with a plain explanation and `review.url`. Open that link to see the order and the engine preview, apply the discount, or open the order in the app to submit it for approval.

Limits: one JSON-RPC message per request (no batches), 60 requests a minute and 1,000 a day per IP on top of the API's own limits, ten new sessions an hour per IP, and the workspace record caps. Requests from a browser on another site are refused.

## Local setup

```bash
npm install
cp .env.example .env.local   # or: vercel env pull .env.local
npm run dev
```

Local dev and tests use an in-memory store and rate limiter (`ALLOW_MEMORY_STORE=1`, implied outside production). In production the API **fails closed** unless Upstash Redis is configured or `ALLOW_MEMORY_STORE=1` is set explicitly.

## Scripts

| Script              | Purpose                                                              |
| ------------------- | -------------------------------------------------------------------- |
| `npm run dev`       | Next dev server on port 3000                                         |
| `npm run build`     | Production build                                                     |
| `npm start`         | Serves the production build                                          |
| `npm run typecheck` | `next typegen` (route types), then `tsc --noEmit`, strict            |
| `npm run lint`      | ESLint                                                               |
| `npm run format`    | Prettier, writes in place                                            |
| `npm test`          | Vitest unit tests                                                    |
| `npm run e2e`       | Builds, starts the app, runs Playwright (incl. axe a11y checks)      |
| `npm run media`     | Recaptures the README screenshots and clips (Playwright plus ffmpeg) |

## Environment variables

See `.env.example`. Secrets are server-only and never logged. `GROQ_API_KEY` is read only by the chat route. The full table is in [docs/architecture.md](docs/architecture.md#environment-variables).

## Architecture

[docs/architecture.md](docs/architecture.md) holds the detail: the pricing and rules engines, the API layer, the 3D configurator, contracts and the redline editor, signing and amendments, the API panel, the assistant and its cost controls, the Family Tree, accessibility and performance numbers, and the deploy checklist.

### At a glance

One Next.js App Router project on Vercel. `proxy.ts` mints a signed anonymous session cookie for `/api/*` and `/quote-to-cash/*` only. Every `/api/v1/*` route is an `defineEndpoint` handler (`lib/api/endpoint.ts`) that applies per-IP and per-session rate limits, a body size limit and strict zod validation, then runs against a Redis or in-memory store. The assistant calls the same handlers in-process; its turn loop is `runChatTurn` (`lib/chat/turn.ts`), which the route calls after admitting a request. The Family Tree has no server data or API: its pages are static and everything else runs in the browser (see its section). `lib/about/content.ts` holds the About content and diagrams; `lib/about/tour.ts` the tour steps.

Not affiliated with any employer or vendor. All names, domains and addresses are fictional (`.example` and the RFC 5737 documentation ranges).
