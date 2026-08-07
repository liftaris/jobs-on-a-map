# Expanded Employer Worker Feed Implementation Plan

> **For Hermes:** Use `software-development:subagent-driven-development` to implement this plan task-by-task. Run spec-compliance review before code-quality review for each implementation batch.

**Goal:** Deliver a working local-first Cloudflare Worker that ingests approved public ATS boards through D1 and Queues, publishes a validated progressive NDJSON feed through KV, streams it incrementally into JOAM, expands five-borough extended-technology employer coverage, and preserves identity-first map behavior at higher density.

**Architecture:** One module Worker serves Vite assets and `/api/jobs/*`. A checked-in approved-employer registry is the trust boundary. D1 owns refresh/current state, one Queue message refreshes one board, a finalized run atomically replaces a deterministic KV NDJSON publication, and the browser incrementally parses warm or resumable cold streams. Low zoom uses deterministic identity-aware multi-logo stacks; high zoom retains individual logo/count markers and exact office points.

**Tech Stack:** React 19, TypeScript 6, Vite 8, Bun, `@cloudflare/vite-plugin`, Wrangler 4, workerd/Miniflare, D1, KV, Queues, Vitest 4, `@cloudflare/vitest-pool-workers`, Playwright, Google Maps JS.

**Execution boundary:** Work only in `/home/kaio/Dev/job-on-a-map/.worktrees/expanded-employer-worker` on `feat/expanded-employer-worker`. Commit locally in coherent units. Do not touch the primary checkout, push, merge, deploy, authenticate, provision remote resources, or run billable Google-live tests.

---

## Task 1: Establish the local Cloudflare runtime

**Objective:** Make the existing Vite application run through one local Worker with generated bindings and no Cloudflare account.

**Files:**
- Modify: `package.json`
- Modify: `bun.lock`
- Modify: `vite.config.ts`
- Modify: `tsconfig.json`
- Modify: `tsconfig.node.json`
- Create: `tsconfig.worker.json`
- Create: `wrangler.jsonc`
- Create generated: `worker-configuration.d.ts`
- Create: `worker/index.ts`
- Modify: `.gitignore`

**Step 1: Add Cloudflare development dependencies**

Add compatible current releases:

```json
{
  "@cloudflare/vite-plugin": "^1.51.0",
  "@cloudflare/vitest-pool-workers": "^0.20.2",
  "@cloudflare/workers-types": "^5.20260804.1",
  "wrangler": "^4.119.0"
}
```

Add scripts whose default form is local-only:

```json
{
  "dev": "vite",
  "worker:types": "wrangler types --config wrangler.jsonc",
  "worker:types:check": "wrangler types --config wrangler.jsonc --check",
  "db:migrate:local": "wrangler d1 migrations apply DB --local --config wrangler.jsonc",
  "db:bootstrap:local": "wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/bootstrap-local.sql",
  "worker:dry-run": "wrangler deploy --dry-run --config wrangler.jsonc"
}
```

Do not add login, remote, account, deploy, or resource-creation scripts.

**Step 2: Route Vite through the Worker**

Add `cloudflare({ persistState: { path: '.wrangler/state' } })` to `vite.config.ts` while preserving React, Tailwind, aliases, and chunk limits. Read `wrangler.jsonc` through the plugin rather than duplicating bindings inline.

**Step 3: Create `wrangler.jsonc`**

Use the installed Wrangler schema and this binding contract:

```jsonc
{
  "$schema": "./node_modules/wrangler/config-schema.json",
  "name": "job-on-a-map",
  "main": "worker/index.ts",
  "compatibility_date": "2026-08-06",
  "compatibility_flags": ["nodejs_compat"],
  "assets": {
    "directory": "./dist",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*"]
  },
  "d1_databases": [
    { "binding": "DB", "database_name": "joam-local", "migrations_dir": "./migrations" }
  ],
  "kv_namespaces": [{ "binding": "JOB_FEED" }],
  "queues": {
    "producers": [{ "binding": "JOB_REFRESH_QUEUE", "queue": "joam-job-refresh" }],
    "consumers": [
      { "queue": "joam-job-refresh", "max_batch_size": 1, "max_batch_timeout": 1, "max_retries": 2, "max_concurrency": 1 }
    ]
  },
  "triggers": { "crons": ["0 */6 * * *"] },
  "observability": {
    "enabled": true,
    "logs": { "enabled": true, "head_sampling_rate": 1 },
    "traces": { "enabled": true, "head_sampling_rate": 0.01 }
  }
}
```

Verify every field against `node_modules/wrangler/config-schema.json`. Keep IDs omitted and all bindings local.

**Step 4: Add the Worker entrypoint and compiler boundary**

Begin with an asset-forwarding fetch handler and explicit placeholders for API routes, queue, and scheduled handlers. Use generated `Env` and `satisfies ExportedHandler<Env, RefreshQueueMessage>`; never hand-write `Env`, use `any`, or double-cast.

`tsconfig.worker.json` must include `worker/`, shared data modules, and `worker-configuration.d.ts`. Add it to the root references without polluting browser compilation with Worker globals.

**Step 5: Generate and verify binding types**

Run:

```bash
bun install
bun run worker:types
bun run typecheck
bun run build
```

Expected: generated `Env` includes `ASSETS`, `DB`, `JOB_FEED`, and `JOB_REFRESH_QUEUE`; TypeScript and Vite build pass without Cloudflare auth.

**Step 6: Commit**

```bash
git add package.json bun.lock vite.config.ts tsconfig.json tsconfig.node.json tsconfig.worker.json wrangler.jsonc worker/index.ts worker-configuration.d.ts .gitignore
git commit -m "feat(worker): establish local Cloudflare runtime"
```

---

## Task 2: Define the approved registry and NDJSON protocol

**Objective:** Establish strict shared schemas for audited employers and self-contained feed records before implementing persistence.

**Files:**
- Modify: `src/data/types.ts`
- Replace/modify: `src/data/company-registry.ts`
- Create: `src/data/registry/types.ts`
- Create: `src/data/registry/validation.ts`
- Create: `src/data/feed/protocol.ts`
- Create: `src/data/feed/validation.ts`
- Create: `src/data/feed/validation.test.ts`
- Modify: `src/test/fixtures/job-dataset.ts`

**Step 1: Write failing registry/feed validation tests**

Cover one complete employer, malformed evidence URLs/dates, duplicate company IDs, duplicate registry sequences, a valid header/company/completion stream, duplicate company/job IDs, count mismatches, undeclared keys, cross-company jobs, malformed HTTPS/timestamps, and schema-version drift.

Tests must use compact synthetic records and no production totals.

**Step 2: Extend shared types**

Add:

```ts
export type NycBorough = 'manhattan' | 'brooklyn' | 'queens' | 'bronx' | 'staten-island'
export type RoleFamily =
  | 'engineering'
  | 'data-ai'
  | 'infrastructure-sre-devops'
  | 'security'
  | 'it-qa'
  | 'product'
  | 'product-ux-design'
  | 'solutions-architecture-engineering'
  | 'technical-support'
```

Add optional role provenance to normalized `Job`; require it on `PublishedJob`. Replace the minimal registry entry with the approved evidence structure from the design. Product-facing `Company` remains evidence-free.

**Step 3: Implement strict validation**

Follow the existing `validation.ts` style:

- fail on undeclared keys;
- require exact schema version `1`;
- require HTTPS evidence and canonical links;
- require valid date-only evidence timestamps and full ISO run timestamps;
- reject duplicate IDs/sequences;
- validate `markerJobCount === jobs.length`; and
- reject a job whose `companyId` differs from its envelope.

Export pure parse/assert functions used by Worker publication and browser parsing.

**Step 4: Preserve deterministic fixtures**

Keep the standard fixture small and independent of the production registry. Do not map the entire production registry into test data.

**Step 5: Verify**

```bash
bun run test:run -- src/data/feed/validation.test.ts src/data/repository.test.ts
bun run typecheck
```

**Step 6: Commit**

```bash
git add src/data src/test/fixtures/job-dataset.ts
git commit -m "feat(data): define audited feed contracts"
```

---

## Task 3: Implement five-borough and role classifiers

**Objective:** Replace the Manhattan substring matcher and add deterministic extended-technology role provenance.

**Files:**
- Replace: `src/data/job-boards/location.ts`
- Create: `src/data/job-boards/location.test.ts`
- Create: `src/data/roles/classifier.ts`
- Create: `src/data/roles/classifier.test.ts`
- Modify: `src/data/job-boards/greenhouse.ts`
- Modify: `src/data/job-boards/ashby.ts`
- Modify: `src/data/job-boards/lever.ts`
- Modify: `src/data/job-boards/adapters.test.ts`

**Step 1: Write location contract tests**

Use one table covering:

- New York City, NYC, Manhattan, New York County;
- Brooklyn, Kings County;
- Queens, Queens County, Long Island City;
- Bronx, Bronx County, The Bronx;
- Staten Island, Richmond County;
- representative official ZIPs from every borough;
- reviewed exact-label override; and
- exclusions: New York State, Remote - New York, New York Metro, Jersey City/New Jersey, Nassau/Suffolk, generic Long Island, bare ambiguous state text.

Assert `{ eligible, borough, ruleId, ruleVersion }`, not implementation regexes.

**Step 2: Implement ordered location rules**

Export a version constant and a structured decision. Normalize punctuation/whitespace without destroying ZIP or county evidence. Apply reviewed overrides first, explicit exclusions before broad aliases, and ZIPs through a checked-in official allowlist.

**Step 3: Write role-family contract tests**

Use one cohesive positive case per family and high-risk exclusions:

- physical security;
- product marketing;
- brand/graphic/fashion-only design;
- customer support without technical evidence;
- recruiters/talent;
- civil/mechanical/building engineering; and
- ambiguous keyword-only titles.

Include title plus optional team/department inputs and assert stable rule IDs/versions.

**Step 4: Implement ordered role rules**

Exclusions precede includes. Classification uses title/team/department only. Reviewed provider-job overrides are exact and reasoned. Unknown remains excluded.

**Step 5: Update adapters**

Adapters normalize every five-borough job and attach location decision provenance. They do not apply role publication filtering; Worker ingestion applies the role classifier so D1 can retain excluded NYC jobs. Continue omitting descriptions and unsupported fields.

**Step 6: Verify**

```bash
bun run test:run -- src/data/job-boards/location.test.ts src/data/roles/classifier.test.ts src/data/job-boards/adapters.test.ts
bun run typecheck
```

**Step 7: Commit**

```bash
git add src/data/job-boards src/data/roles
git commit -m "feat(data): classify five-borough technology roles"
```

---

## Task 4: Add D1 schema and repository contracts

**Objective:** Create durable idempotent refresh/current/publication state with last-good retention.

**Files:**
- Create: `migrations/0001_job_feed.sql`
- Create: `scripts/bootstrap-local.sql`
- Create: `worker/db/types.ts`
- Create: `worker/db/repository.ts`
- Create: `worker/db/repository.test.ts`
- Create: `vitest.worker.config.ts`

**Step 1: Write D1 migration**

Create tables and indexes for:

- `refresh_runs`;
- `board_runs` with `(run_id, company_id)` uniqueness and stable sequence;
- `board_state` keyed by company;
- `jobs` keyed by stable normalized job ID with active/location/role provenance;
- `job_observations` keyed by run/company/job for transactional deactivation; and
- singleton `publication_state`.

Use explicit check constraints for states and required timestamps. Do not store raw JSON payloads or descriptions.

**Step 2: Configure Worker-runtime tests**

Use `@cloudflare/vitest-pool-workers` with the real `wrangler.jsonc` and migration setup. Keep these tests separate from jsdom Vitest while sharing the same canonical `bun run test` aggregate script.

**Step 3: Write failing repository tests**

Prove:

1. concurrent run creation returns one active run;
2. registry sequences are preserved;
3. duplicate board claims do not reprocess;
4. a successful complete board upserts observations and deactivates missing prior jobs;
5. a failed board preserves active/last-good jobs;
6. terminal board transitions are idempotent; and
7. only a fully settled run can claim finalization.

Use real local D1 bindings and transactions, not SQL string snapshots.

**Step 4: Implement repository functions**

Required pure/public boundary:

```ts
createOrReuseRefreshRun(env, source, registry)
claimBoardRun(env, runId, companyId)
applySuccessfulBoard(env, runId, employer, snapshot, decisions)
applyFailedBoard(env, runId, employer, error)
claimRunFinalization(env, runId)
listPublishedCompanies(env, runId)
readColdProgress(env, runId, afterSequence)
commitPublication(env, metadata)
```

Every multi-row state transition is transactional through D1 batch/transaction semantics supported by current types.

**Step 5: Bootstrap local empty state**

`bootstrap-local.sql` inserts only the singleton publication row shape and no fabricated employers/jobs. The runtime may publish a valid empty feed explicitly through a local bootstrap route/command.

**Step 6: Verify**

```bash
bun run db:migrate:local
bun run db:bootstrap:local
bun run test:worker -- worker/db/repository.test.ts
bun run worker:types:check
```

**Step 7: Commit**

```bash
git add migrations scripts/bootstrap-local.sql worker/db vitest.worker.config.ts package.json bun.lock
git commit -m "feat(worker): persist refresh and publication state"
```

---

## Task 5: Implement Queue ingestion and run finalization

**Objective:** Refresh one approved board per Queue message with deadlines, pacing, last-good retention, and exactly-once logical finalization.

**Files:**
- Create: `worker/refresh/message.ts`
- Create: `worker/refresh/fetch-board.ts`
- Create: `worker/refresh/consumer.ts`
- Create: `worker/refresh/run.ts`
- Create: `worker/refresh/consumer.test.ts`
- Modify: `worker/index.ts`

**Step 1: Write failing Queue tests**

Use controlled adapters and fake timers to prove:

- one message maps to one exact approved registry entry;
- unknown company IDs fail closed;
- complete operation aborts at 15 seconds;
- a timeout/failure does not alter prior active jobs;
- duplicate delivery of a succeeded board is a no-op;
- Lever calls honor pacing without real sleeps;
- successful complete snapshots classify and persist all NYC jobs;
- only eligible roles publish later; and
- the last settled board claims finalization once.

**Step 2: Implement the complete-operation deadline**

Use a child `AbortController`, injected timer seam, and `Promise.race` that covers fetch, response parsing, validation, and normalization. Preserve outer runtime cancellation but sanitize external parse errors.

**Step 3: Implement run start**

Create/reuse the active D1 run, insert board rows, and `sendBatch` or await one `send` per plain `{ runId, companyId }` message. No `Response`, `Error`, class instance, or function crosses the Queue boundary.

**Step 4: Implement consumer**

Claim, fetch, validate, classify, persist success/failure, acknowledge/retry deliberately, and attempt finalization. All Promises are awaited/returned. Log structured IDs/status only; never raw payloads or descriptions.

**Step 5: Wire `queue` and `scheduled` handlers**

The scheduled handler calls the same idempotent run-start path and tracks it with `ctx.waitUntil()`. It performs no discovery.

**Step 6: Verify**

```bash
bun run test:worker -- worker/refresh/consumer.test.ts
bun run typecheck
bun run lint
```

**Step 7: Commit**

```bash
git add worker/refresh worker/index.ts
git commit -m "feat(worker): refresh approved boards through queues"
```

---

## Task 6: Publish and serve warm/resumable cold NDJSON

**Objective:** Atomically publish deterministic KV feeds and progressively stream a true cold run from D1 within bounded request work.

**Files:**
- Create: `worker/feed/publish.ts`
- Create: `worker/feed/cold-stream.ts`
- Create: `worker/feed/routes.ts`
- Create: `worker/feed/routes.test.ts`
- Modify: `worker/refresh/consumer.ts`
- Modify: `worker/index.ts`

**Step 1: Write failing feed route tests**

Prove:

- warm `GET /api/jobs/feed` requests `JOB_FEED.get(key, { type: 'stream' })` and forwards the stream without calling `.text()`/`.json()`;
- publication order and bytes are deterministic for shuffled D1 rows;
- invalid generated envelopes block publication and leave prior KV state untouched;
- `POST /api/jobs/refresh` creates or reuses one run;
- cold stream emits header, append-only company/error records, and completion;
- bounded polling emits continuation before the configured budget;
- continuation resumes after sequence without duplicates; and
- disconnect does not cancel Queue work.

Use injected poll and delay functions, no real timing sleeps.

**Step 2: Implement deterministic publication**

Read active eligible jobs in stable registry/title/job-ID order, assemble self-contained company envelopes, validate every record, encode newline-delimited JSON, and write KV. Update D1 publication metadata only after KV success.

**Step 3: Implement warm stream**

Read the current publication pointer from D1, then KV with stream type. Return media type, `no-store` browser cache semantics unless explicitly justified, schema version, and run metadata headers. Do not buffer.

**Step 4: Implement cold stream**

Create/reuse a run, emit header, poll terminal board sequences in bounded batches, encode company/error records, and return continuation/completion. Keep D1 query count below the explicit budget.

**Step 5: Wire routes and asset fallback**

Only `/api/jobs/feed`, `/api/jobs/refresh`, an explicit local test/bootstrap route if needed, and method-correct errors are handled by API routing. All non-API requests forward to `env.ASSETS.fetch(request)`.

**Step 6: Verify**

```bash
bun run test:worker -- worker/feed/routes.test.ts
bun run worker:types:check
bun run typecheck
```

**Step 7: Commit**

```bash
git add worker/feed worker/refresh/consumer.ts worker/index.ts
git commit -m "feat(worker): stream published job feeds"
```

---

## Task 7: Replace browser-direct loading with incremental Worker feeds

**Objective:** Parse same-origin NDJSON incrementally while preserving search, selection, and focus as companies arrive.

**Files:**
- Create: `src/data/worker-client/ndjson.ts`
- Create: `src/data/worker-client/data-source.ts`
- Create: `src/data/worker-client/data-source.test.ts`
- Modify: `src/data/job-boards/data-source.ts`
- Delete: `src/data/job-boards/cache.ts`
- Delete/replace: browser-direct-only tests in `src/data/job-boards/data-source.test.ts`
- Modify: `src/hooks/use-job-data.ts`
- Modify: `src/components/jobs/job-data-boundary.tsx`
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`
- Modify: `src/main.tsx`
- Modify: `src/test/fixtures/job-data-source.ts`

**Step 1: Write failing parser/source tests**

Cover arbitrary chunk boundaries, multiple lines per chunk, CRLF rejection or normalization decision, UTF-8 decode boundaries, duplicate/unknown/malformed records, continuation reconnect, abort, partial immutable emissions, deterministic sequence ordering, terminal empty/error behavior, and no provider-host requests.

**Step 2: Implement NDJSON iteration**

Use `response.body.getReader()` and streaming `TextDecoder`. Bound individual line size and total accepted records. Validate each record with the shared protocol before mutating accumulated state.

**Step 3: Implement incremental source**

Fetch same-origin `/api/jobs/feed`, accumulate envelopes by sequence, reconnect on continuation, and emit:

```ts
type JobDataState =
  | { status: 'loading' }
  | { status: 'ready'; dataset: Dataset; progress: FeedProgress; errors: FeedError[] }
  | { status: 'error'; errors: FeedError[] }
```

Every ready dataset contains all previously accepted companies/jobs. A warm refresh never mixes replacement fragments over last-good data.

**Step 4: Preserve user state**

Update `useJobSearch` only as needed so focused company/job IDs survive append-only growth. Remove a selection only when the settled feed proves the entity absent, not because an early partial dataset has not emitted it yet.

**Step 5: Avoid live-region spam**

Keep visual counts current but announce aggregate counts only when `progress.complete` becomes true. Loading/error/status copy becomes Worker/feed-neutral.

**Step 6: Replace production source**

`main.tsx` creates the same-origin Worker source. `VITE_JOB_DATA_TEST_MODE=1` keeps the explicit deterministic fixture for standard browser tests. Remove browser Cache Storage from production.

**Step 7: Verify**

```bash
bun run test:run -- src/data/worker-client/data-source.test.ts src/App.test.tsx src/components/jobs/jobs.test.tsx
bun run typecheck
```

**Step 8: Commit**

```bash
git add src
git commit -m "feat(data): render progressive Worker feeds"
```

---

## Task 8: Add identity-aware low-zoom marker stacks

**Objective:** Keep every represented company identifiable when the registry exceeds individual-marker capacity.

**Files:**
- Create: `src/lib/identity-stack-layout.ts`
- Create: `src/lib/identity-stack-layout.test.ts`
- Create: `src/components/map/company-stack-marker.tsx`
- Create: `src/components/map/company-stack-marker.test.tsx`
- Modify: `src/components/map/company-marker.tsx`
- Modify: `src/components/map/job-map.tsx`
- Modify: `src/components/map/job-map.test.tsx`
- Modify: `src/lib/marker-layout.ts`
- Modify: `src/lib/marker-layout.test.ts`
- Modify: `src/components/map/map-camera-controller.tsx`
- Modify: `e2e/job-map.spec.ts`

**Step 1: Write pure stack-layout tests**

Prove:

- isolated nodes remain individual;
- low-zoom collision groups become stacks;
- stacks expose every member and split at the fixed visible-logo cap;
- no `+N`/anonymous overflow exists;
- input order does not change stack IDs/membership;
- high zoom returns individuals;
- expanded stacks return their individual members; and
- 320 px/randomized node rectangles remain in bounds/non-overlapping after final layout.

**Step 2: Implement pure node derivation**

Create stable `individual` and `stack` map nodes from visible projected companies, zoom, and optional expanded stack. Stack IDs derive from sorted member IDs; sibling chunks use stable indexes.

**Step 3: Build the stack control**

Render every member logo with an attached or directly associated matching-job count. Its accessible name enumerates each company and count. Add monogram fallback, one native button, `aria-expanded`, and no aggregate-only identity.

**Step 4: Implement roving tabindex and transitions**

Exactly one settled visible marker/stack has `tabIndex=0`; all others `-1`. Arrow keys update roving focus. Enter/click expands a stack. Escape from an expanded member collapses and restores focus to its originating stack. Offscreen controls are absent from order.

**Step 5: Preserve exact points and map behavior**

Render inert exact-coordinate points for every company at every zoom. High zoom retains current individual controls and collision layout. Expand default map bounds/center/zoom to cover all five boroughs while preserving selected-office pan/zoom/tilt behavior.

**Step 6: Browser verification**

Add zero-network Playwright checks for stack identity, expansion, Escape focus restoration, visible-only arrow navigation, and non-overlap at desktop/mobile/320 px. Do not assert a production company total.

**Step 7: Verify**

```bash
bun run test:run -- src/lib/identity-stack-layout.test.ts src/components/map/company-stack-marker.test.tsx src/components/map/job-map.test.tsx src/lib/marker-layout.test.ts
bun run test:e2e -- e2e/job-map.spec.ts
bun run typecheck
```

**Step 8: Commit**

```bash
git add src/lib src/components/map e2e/job-map.spec.ts
git commit -m "feat(map): add identity-aware low-zoom stacks"
```

---

## Task 9: Build local curation artifacts and approve evidence-complete employers

**Objective:** Make expanded coverage auditable and add only candidates that pass every registry gate.

**Files:**
- Create: `scripts/curation/README.md`
- Create: `scripts/curation/manifest.schema.json` or TypeScript validator
- Create: `scripts/curation/discover-common-crawl.ts`
- Create: `scripts/curation/discover-dol.ts`
- Create: `scripts/curation/review-candidates.ts`
- Create: `data/curation/manifest.json`
- Create: `data/curation/candidates.json`
- Modify: `src/data/company-registry.ts`
- Add approved assets under: `public/logos/`
- Modify: `docs/data-sources.md`

**Step 1: Define deterministic curation outputs**

Manifest records pinned Common Crawl collection, DOL release/worksite URLs and digests, parser versions, run date, and coverage limitations. Candidate rows distinguish nominated, approved, pending, and rejected status with machine-readable reasons.

**Step 2: Implement bounded local discovery**

- Common Crawl: parse only already-indexed Greenhouse/Ashby public URLs; no tenant slug guessing.
- DOL: use latest complete release plus matching worksite file, join by case number, select five NYC counties, deduplicate cases, and use filings only as candidate evidence.
- Lever: accept only exact employer-owned careers links supplied to review input.

Discovery commands are never imported by Worker/browser bundles.

**Step 3: Reverify initial candidates**

Review Point72, The New York Times, Harry's, Datadog, MongoDB, Braze, Ramp, Spotify, and SoundCloud. Keep Figma, Brex, Rent the Runway, Vox Media, and VSA Partners pending unless exact employer-owned office evidence and all other gates are complete.

For each approval record exact board, current eligible role evidence, employer-owned address URL, reviewed coordinates, official logo source, and verification date. Do not record volatile counts.

**Step 4: Add local logos safely**

Download only official/reviewable identity assets, normalize to practical local PNG/SVG files without inventing artwork, and record source URLs/digests. If a logo source cannot be defended, keep the employer pending.

**Step 5: Validate registry and asset completeness**

Run a pure registry validator that ensures every approved entry has evidence, dates, coordinates, a supported board, and an existing local asset. No candidate status determines approval automatically.

**Step 6: Commit**

```bash
git add scripts/curation data/curation src/data/company-registry.ts public/logos docs/data-sources.md
git commit -m "feat(data): expand audited employer coverage"
```

---

## Task 10: Exercise the real local Worker and finish documentation

**Objective:** Prove a fresh local artifact works with local bindings and controlled providers, then document exact operator commands and constraints.

**Files:**
- Create/modify: `worker/integration/local-worker.test.ts`
- Modify: `README.md`
- Modify: `docs/data-sources.md`
- Modify: `docs/superpowers/specs/2026-08-02-job-on-a-map-design.md`
- Modify: `docs/superpowers/specs/2026-08-06-direct-job-board-data-design.md`
- Modify: `.env.example` only if needed for explicit test mode; never add job-data secrets
- Modify: `package.json`

**Step 1: Add local Worker integration coverage**

With fresh `.wrangler/state` in an isolated temporary path:

1. apply migrations;
2. bootstrap empty publication;
3. start the local Vite/Worker runtime on a strict owned port;
4. trigger a controlled deterministic refresh;
5. observe progressive NDJSON records and continuation if configured;
6. verify the UI receives companies incrementally; and
7. confirm no remote Cloudflare/provider/Google requests occur.

Use deterministic test bindings/adapters selected only by explicit test configuration. Prevent fixture code from entering the production bundle.

**Step 2: Update docs**

README must include:

```bash
bun install
bun run worker:types
bun run db:migrate:local
bun run db:bootstrap:local
bun run dev
```

Document optional reviewed-board refresh separately. Replace fixed 20-company, Manhattan-only, browser-cache, no-backend, and Cloudflare-deferred claims. State pinned-universe coverage and office-anchor limits.

Mark the superseded sections in prior designs without rewriting historical rationale.

**Step 3: Run fixture leakage and secret scans**

Search production Worker/browser bundles for test company names, raw ATS fixture descriptions, plausible secrets, remote resource IDs, and provider-direct browser URLs. Findings must be zero except intentional adapter endpoint literals in Worker-shared code.

**Step 4: Verify full quality gates**

Run fresh, complete commands with `NODE_ENV=test`:

```bash
bun run worker:types:check
bun run db:migrate:local
bun run db:bootstrap:local
bun run test:run
bun run test:worker
bun run lint
bun run typecheck
bun run build
bun run test:e2e
bun run worker:dry-run
```

Run the real local Worker smoke on a strict port, axe, and explicit 320 px geometry checks. Do not run `test:google-live`.

The dry run is allowed only after confirming the installed command does not authenticate, provision, or deploy. Otherwise omit it and report the reason.

**Step 5: Commit documentation/integration changes**

```bash
git add README.md docs .env.example package.json bun.lock worker/integration
git commit -m "docs: document local Worker job feeds"
```

---

## Task 11: Final multi-discipline review and repair

**Objective:** Confirm the branch meets the approved design without hidden regressions or unsupported claims.

**Files:** All branch changes, read in full during review.

**Step 1: Spec-compliance review**

Verify every requirement from `docs/superpowers/specs/2026-08-06-expanded-employer-worker-feed-design.md`, especially local-first startup, last-good retention, KV streaming, cold continuation, evidence gates, five boroughs, role provenance, and identity stacks.

**Step 2: Cloudflare review**

Retrieve current official best practices/types/schema again. Check generated Env, binding/config consistency, streaming, Promise handling, serializable Queue messages, module-global state, structured errors/logs, secrets, and dry-run safety.

**Step 3: Data/security/privacy review**

Verify no raw descriptions/payloads/application data persist; failed fetches cannot deactivate jobs; canonical URLs are provider-owned; evidence/overrides are reviewable; errors contain no credentials/query-bearing provider URLs; and no internet-wide completeness claim appears.

**Step 4: Accessibility/map review**

Verify one roving map tab stop, visible-only arrow navigation, stack names, expansion/collapse focus, exact points, reduced motion, non-overlap, 320 px bounds, stable list selection during incremental data, and axe.

**Step 5: Test-quality review**

Remove regression-only, redundant, brittle, fixed-count, broad snapshot, CSS-string, real-sleep, or provider-live automated tests. Keep only durable architecture/classifier/stream/geometry contracts.

**Step 6: Fix all blocking findings and rerun full gates**

Do not accept subagent self-reports. Inspect diffs and run every canonical command yourself.

**Step 7: Final repository verification**

```bash
git diff main...HEAD --check
git status --short --branch
git log --oneline --decorate main..HEAD
git diff --stat main...HEAD
```

Expected: feature worktree clean, all changes committed on `feat/expanded-employer-worker`, primary `main` untouched, no push/merge/deploy.

---

## Final acceptance checklist

- [ ] `bun run dev` serves assets and Worker APIs locally without Cloudflare credentials.
- [ ] Local D1 migrations/bootstrap are reproducible from a fresh state.
- [ ] Production browser code makes no direct ATS requests.
- [ ] Registry entries carry board/office/logo evidence and verification dates.
- [ ] Five-borough classifier returns structured versioned decisions.
- [ ] Role classifier covers every approved family and high-risk exclusions.
- [ ] D1 run/board/job/publication transitions are idempotent.
- [ ] Failed/partial boards retain last-good jobs and cannot deactivate them.
- [ ] Queue operations have a complete 15-second deadline and Lever pacing.
- [ ] Finalized runs write validated deterministic NDJSON to KV.
- [ ] Warm KV responses use stream reads without buffering.
- [ ] Cold streams append companies and resume by continuation cursor.
- [ ] Browser renders company groups/markers incrementally and keeps focus/selection stable.
- [ ] Screen readers do not receive one count announcement per company record.
- [ ] Low-zoom stacks expose every company logo/count and never use anonymous overflow.
- [ ] Stack expansion, Escape restoration, roving tabindex, and visible-only arrows work.
- [ ] Exact office points and Google map/detail behavior remain intact.
- [ ] Standard tests are zero-network and do not run Google-live.
- [ ] Full unit, Worker, lint, typecheck, build, Playwright, axe, and local smoke gates pass.
- [ ] No remote Cloudflare resource, auth, provider mutation, deployment, push, merge, or main change occurred.
