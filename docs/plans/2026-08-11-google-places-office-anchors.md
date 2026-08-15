# Google Places Office Anchors Implementation Plan

**Status:** Historical implementation plan. Superseded by `docs/plans/2026-08-14-d1-office-anchor-research-hookup.md` and the current contract in `docs/data-sources.md`.

> **For Hermes:** Use `software-development:subagent-driven-development` to implement this plan task-by-task. Run spec-compliance review before code-quality review for each implementation batch.

**Goal:** Add a policy-safe autonomous Google Places lookup that stores only Place IDs for centroid employers and resolves those IDs into transient exact markers when JOAM's lazy Google map loads.

**Architecture:** The existing scheduled Worker reserves one due centroid employer in D1, performs at most two bounded Places Text Search requests, deterministically selects one company/domain/NYC match, and persists only its Place ID plus JOAM-owned run state. Normal feed publication joins that optional ID without changing the durable centroid office. A map-layer resolver fetches Place details with the existing browser Maps runtime and replaces only the mounted map's in-memory company groups.

**Tech Stack:** React 19, TypeScript 6, Vite 8, Bun, Google Maps JavaScript Places library, Places API Text Search (New), Cloudflare Worker, D1, KV, Queues, Wrangler 4, Vitest 4, `@cloudflare/vitest-pool-workers`.

**Design:** `docs/superpowers/specs/2026-08-11-google-places-office-anchor-design.md`

**Execution boundary:** Work only in `/home/kaio/Dev/job-on-a-map/.worktrees/google-places-office-anchors` on `feat/google-places-office-anchors`. Commit coherent tested units locally. Do not push, merge, deploy, enable APIs, change remote secrets, provision resources, or persist live Google response content.

## Policy execution amendment

This amendment overrides conflicting detail in later task text:

1. The feature is a disabled local capability. Production enablement requires a confirmed non-EEA billing account, public Google Terms/Privacy notices, written Google confirmation for ancillary use in a jobs-listing product, key/quota controls, and verified attribution behavior.
2. Persist only Place IDs and independent JOAM workflow metadata. Detailed `no-match`, `rejected`, and `ambiguous` values may exist transiently inside the classifier/client but every completed run without a selected Place ID persists only generic `no-selection`. Do not persist scores, reason codes, candidate counts/ranks, or summaries derived from Google results.
3. `registry_place_state` must persist the selected registry version, baseline fingerprint, and an 11-month recheck date so an old ID cannot reactivate after anchor drift.
4. Use only the employer primary domain for both server and browser validation.
5. Text Search uses `pageSize: 5` and an NYC `locationRestriction` rectangle, not deprecated `maxResultCount` or a Manhattan bias.
6. Use `.dev.vars.example` as the Worker secret-name/type manifest. Update `package.json` Worker type scripts to pass that file; never place the secret in Wrangler config.
7. Browser detail requests include `attributions`; render every returned third-party attribution inside the map-associated surface.
8. The feed schema change advances the KV key prefix. A publication pointer to an older schema is a cold miss that starts/streams a current refresh, not a terminal client error.

---

## Task 1: Add Place-run and active-state persistence

**Objective:** Establish strict D1 contracts for one active lookup, append-only outcomes, cooldown admission, and one active Place ID per centroid employer.

**Files:**
- Create: `migrations/0003_google_places_office_anchors.sql`
- Create: `worker/places/repository.ts`
- Create: `worker/places/repository.test.ts`
- Modify: `worker/test/apply-migrations.ts`

**Step 1: Write failing repository tests**

Cover:

1. oldest eligible centroid selection;
2. checked-in exact anchors are ineligible;
3. an unsuppressed active Place ID is ineligible;
4. no-change and provider-failure cooldowns;
5. four-run UTC admission cap;
6. one global active run under concurrent reservation;
7. selected Place ID commit with matching registry version/fingerprint;
8. stale registry/fingerprint rejection;
9. removed employer cascades state and history;
10. no schema column capable of retaining Google address, coordinate, name, website, type, snippet, or payload content.

Run:

```bash
bun run test:worker -- worker/places/repository.test.ts
```

Expected: FAIL because the migration and repository do not exist.

**Step 2: Add migration 0003**

Create:

```sql
CREATE TABLE office_place_runs (...);
CREATE UNIQUE INDEX office_place_runs_one_active
  ON office_place_runs ((1)) WHERE state = 'running';
CREATE INDEX office_place_runs_company_due
  ON office_place_runs (company_id, next_eligible_at, started_at DESC);

CREATE TABLE registry_place_state (...);
```

Use foreign keys to `registry_employers(company_id)`, strict state/outcome consistency checks, bounded Place IDs, UTC timestamps, and `ON DELETE CASCADE`. Store query variant and sanitized error code only; do not add raw provider fields.

**Step 3: Implement repository contracts**

Export focused functions:

```ts
reserveNextPlaceRun(db, trigger, now, createId)
completePlaceRunWithSelection(db, runId, placeId, now)
completePlaceRunWithoutSelection(db, runId, outcome, now)
failPlaceRun(db, runId, errorCode, now)
readActivePlaceIds(db)
```

Reservation must snapshot registry version and a stable baseline-anchor fingerprint. Selection must compare those values again inside the conditional D1 write before inserting/updating `registry_place_state`.

**Step 4: Verify**

```bash
bun run test:worker -- worker/places/repository.test.ts
bun run worker:types:check
```

Expected: repository tests pass and binding types remain current.

**Step 5: Commit**

```bash
git add migrations/0003_google_places_office_anchors.sql worker/places/repository.ts worker/places/repository.test.ts worker/test/apply-migrations.ts
git commit -m "feat(worker): persist Places anchor selections"
```

---

## Task 2: Build the bounded Places client and deterministic classifier

**Objective:** Call Text Search safely and select only one strong company-owned NYC office candidate without retaining Google response content.

**Files:**
- Create: `worker/places/contracts.ts`
- Create: `worker/places/classification.ts`
- Create: `worker/places/classification.test.ts`
- Create: `worker/places/client.ts`
- Create: `worker/places/client.test.ts`

**Step 1: Write failing classifier tests**

Use synthetic Places-shaped objects, never recorded live responses. Cover:

- exact domain + company name + operational NYC corporate office passes;
- approved evidence subdomain passes;
- wrong domain fails;
- same-name unrelated business fails;
- building-only identity fails;
- customer-facing fitness/store/restaurant/lodging/transit/entertainment types fail;
- missing/non-operational status fails where appropriate;
- non-NYC coordinate or non-street address fails;
- zero accepted candidates yields `no-match` or `rejected` correctly;
- two accepted distinct IDs yields `ambiguous`;
- duplicate rows for one Place ID collapse before classification.

**Step 2: Implement strict transient contracts**

Define the smallest response shape and validate every external value at runtime. Keep normalized fields inside function scope. Export a final result union containing only:

```ts
type PlaceSelection =
  | { outcome: 'selected'; placeId: string }
  | { outcome: 'no-match' | 'rejected' | 'ambiguous' }
```

Do not return formatted address, coordinates, website URI, display name, or types from the classifier boundary.

**Step 3: Write failing client tests**

Mock `fetch` and cover:

- exact endpoint, method, fixed field mask, language/region, Manhattan bias, and result count;
- API key sent only in `X-Goog-Api-Key`;
- maximum two calls and fallback only after no-match/rejected;
- no fallback after ambiguity or selection;
- timeout, 429, 401/403, 5xx, malformed JSON, and network classifications;
- 256 KiB streaming response cap;
- no raw Google body in thrown errors.

**Step 4: Implement the client**

Use an injected `fetch` dependency and injected timer/abort boundary. Stream response bytes into a bounded buffer before JSON parsing. Request only the design field mask. Return a sanitized union:

```ts
type PlacesLookupResult =
  | { status: 'selected'; placeId: string; queryVariant: 'office' | 'corporate-office'; attempts: number }
  | { status: 'no-change'; outcome: 'no-match' | 'rejected' | 'ambiguous'; queryVariant: ...; attempts: number }
  | { status: 'failed'; code: PlacesProviderErrorCode; attempts: number }
```

**Step 5: Verify and commit**

```bash
bun run test:worker -- worker/places/classification.test.ts worker/places/client.test.ts
git add worker/places
git commit -m "feat(worker): classify bounded Places searches"
```

---

## Task 3: Orchestrate scheduled autonomous lookup

**Objective:** Integrate one Places lookup with the existing cron without blocking or weakening the job refresh path.

**Files:**
- Create: `worker/places/run.ts`
- Create: `worker/places/run.test.ts`
- Modify: `worker/index.ts`
- Modify: `.env.example`
- Modify generated: `worker-configuration.d.ts`

**Step 1: Write failing orchestration tests**

Cover:

- missing `GOOGLE_PLACES_API_KEY` produces a zero-network disabled result;
- no eligible employer produces no network call;
- selected result commits only the Place ID and triggers normal refresh start;
- no-change and failed provider outcomes use their correct repository transitions;
- stale completion does not publish;
- a Places error is caught/logged independently and does not reject the job-refresh promise;
- one scheduled invocation performs at most one employer run.

**Step 2: Implement `runNextPlaceLookup`**

Inject repository, Places lookup, clock, ID generator, logger, and refresh starter for deterministic tests. The production default must:

1. verify a non-empty key;
2. reserve one due run;
3. call the bounded client;
4. conditionally complete D1 state;
5. start or reuse `startRefreshRun` only after a successful selection;
6. return a sanitized structured result.

**Step 3: Integrate the scheduled handler**

Replace the single scheduled promise with an independently caught `Promise.all` or equivalent passed to `context.waitUntil()`. Keep `context.waitUntil` bound; do not destructure it. Job refresh and Places lookup must log separate structured events.

**Step 4: Generate secret-name types safely**

Document `GOOGLE_PLACES_API_KEY=` in `.env.example`. Generate `worker-configuration.d.ts` through Wrangler so the committed type contains the binding name, never a value. Do not put the secret in `wrangler.jsonc` or source.

**Step 5: Verify and commit**

```bash
bun run test:worker -- worker/places/run.test.ts
bun run worker:types:check
bun run typecheck
git add worker/index.ts worker/places/run.ts worker/places/run.test.ts .env.example worker-configuration.d.ts
git commit -m "feat(worker): schedule one Places anchor lookup"
```

---

## Task 4: Carry Place IDs through the validated feed

**Objective:** Publish optional Place IDs for still-centroid employers without changing durable office coordinates or addresses.

**Files:**
- Modify: `src/data/types.ts`
- Modify: `src/data/feed/protocol.ts`
- Modify: `src/data/feed/validation.ts`
- Modify: `src/data/feed/validation.test.ts`
- Modify: `worker/db/repository.ts`
- Modify: `worker/db/types.ts`
- Modify: `worker/db/repository.test.ts`
- Modify: `worker/feed/publish.test.ts` if present, otherwise `worker/feed/routes.test.ts`
- Modify: `worker/integration/local-worker.test.ts`

**Step 1: Write failing feed tests**

Cover:

- schema version increment;
- a centroid company may carry one bounded `officePlaceId`;
- exact office plus `officePlaceId` is rejected;
- blank, oversized, non-string, or undeclared Place ID values are rejected;
- a suppressed or absent state omits the field;
- a selected state joined to a current centroid includes it;
- a later checked-in exact anchor shadows/omits it;
- feed encoding contains the Place ID but no Google-derived address/coordinates beyond the checked-in centroid.

**Step 2: Extend the public contract**

Add optional `officePlaceId?: string` to `Company`, increment `FEED_SCHEMA_VERSION`, and update strict key validation. Keep `CompanyOffice` unchanged.

**Step 3: Join active state at publication**

Extend `listPublishedCompanies` with a left join to `registry_place_state` guarded by:

```sql
registry.anchor_kind IN ('city-centroid', 'borough-centroid')
AND state.suppressed = 0
```

Map only `place_id` into `company.officePlaceId`. Do not copy any Place fields into `board_state`, `registry_employers`, jobs, or publication metadata.

**Step 4: Verify and commit**

```bash
bun run test:run -- src/data/feed/validation.test.ts
bun run test:worker -- worker/db/repository.test.ts worker/integration/local-worker.test.ts
bun run typecheck
git add src/data worker/db worker/feed worker/integration/local-worker.test.ts
git commit -m "feat(feed): publish centroid Place IDs"
```

---

## Task 5: Resolve Place IDs only inside the lazy Google map

**Objective:** Replace eligible centroid markers with live exact/likely map-only groups while preserving zero-network test mode and honest centroid fallback.

**Files:**
- Create: `src/components/map/place-office-resolver.ts`
- Create: `src/components/map/place-office-resolver.test.ts`
- Create: `src/components/map/resolved-job-map.tsx`
- Create: `src/components/map/resolved-job-map.test.tsx`
- Modify: `src/components/map/job-map-feature.tsx`
- Modify: `src/components/map/job-map.test.tsx` only if a durable map contract needs extension

**Step 1: Write failing pure resolver tests**

Use synthetic `google.maps.places.Place` objects and cover:

- live domain/name/status/type/street/NYC validation;
- borough derivation from address components;
- valid details produce an `exact / likely` office;
- invalid/missing fields return no refinement;
- returned office uses Google address/coordinates only in memory;
- input group/company objects are never mutated.

**Step 2: Implement the pure live-detail validator**

Return only a `CompanyOffice | null`. Reuse a shared browser-safe normalization module if doing so avoids divergence, but do not import Worker-only code into the browser bundle.

**Step 3: Write failing React integration tests**

Cover:

- Place library requested only after `GoogleMapsProvider` mounts;
- each Place ID fetched once per mounted resolver;
- maximum four concurrent detail requests;
- map renders centroid groups immediately;
- each valid resolution independently updates its marker group;
- failed/rejected resolution leaves centroid;
- changed props ignore stale prior results;
- test mode makes zero Places calls.

**Step 4: Implement `ResolvedJobMap`**

Use `useMapsLibrary('places')`. Maintain a mounted-lifetime map of Place ID promises/results, a generation guard for prop changes, and an explicit four-request pool. Build refined `CompanyWithJobs[]` immutably and pass them to `JobMap`.

Do not propagate live Google fields back to `App`, job cards, list/detail rail, Aerial View, static data, feed, or caches.

**Step 5: Integrate and verify**

Wrap `JobMap` with `ResolvedJobMap` inside the existing lazy `GoogleMapsProvider`; preserve the current lazy chunk and mobile map activation behavior.

```bash
bun run test:run -- src/components/map/place-office-resolver.test.ts src/components/map/resolved-job-map.test.tsx src/components/map/job-map.test.tsx
bun run typecheck
bun run build
git add src/components/map
git commit -m "feat(map): resolve Place IDs into live markers"
```

---

## Task 6: Prove the full local path and document operation

**Objective:** Verify migration, scheduling, feed publication, and map refinement as one local-first capability and document the secret/policy boundary.

**Files:**
- Modify: `worker/integration/local-worker.test.ts`
- Modify: `README.md`
- Modify: `docs/data-sources.md`
- Modify: `scripts/bootstrap-local.sql` only if migration parity requires it

**Step 1: Add an integration scenario**

Use synthetic provider responses and D1:

1. bootstrap a centroid employer;
2. run one Places lookup with a synthetic strong candidate;
3. persist only its Place ID;
4. complete a normal job refresh;
5. publish/read the feed;
6. assert the centroid and `officePlaceId` are both present;
7. assert no synthetic Google address, coordinate, website, name, type, or body appears in persisted D1 rows or KV output.

**Step 2: Document operation**

README:

- `GOOGLE_PLACES_API_KEY` is an optional Worker secret;
- local development without it remains functional and performs no lookup;
- production setup uses `wrangler secret put GOOGLE_PLACES_API_KEY` only when Kaio explicitly deploys/configures later;
- browser and Worker keys are separate.

`docs/data-sources.md`:

- Google Places supplies durable Place IDs only;
- live details refine the mounted Google map and are not stored;
- Places does not assign jobs to offices;
- exact checked-in registry anchors remain authoritative.

**Step 3: Verify and commit**

```bash
bun run test
bun run lint
bun run typecheck
bun run build
bun run worker:types:check
bun run worker:dry-run
git diff --check
git add README.md docs/data-sources.md worker/integration/local-worker.test.ts scripts/bootstrap-local.sql
git commit -m "docs: document Places anchor operation"
```

If `scripts/bootstrap-local.sql` did not change, omit it from staging.

---

## Task 7: Review and finish the branch

**Objective:** Verify every acceptance criterion against the final code and leave a clean, locally committed branch.

**Files:**
- Review all changes from `592a2d5` to `HEAD`
- Modify only files required by review findings

**Step 1: Spec-compliance review**

Check the final diff against every acceptance criterion in `docs/superpowers/specs/2026-08-11-google-places-office-anchor-design.md`. Search the repository and migrations for accidentally persisted Google fields or raw payloads.

**Step 2: Cloudflare/Google quality review**

Re-read current official Worker best practices, generated Worker types, installed Wrangler schema, and current Google Places policy. Check:

- no unbounded response read;
- no floating promises;
- no module-global request state;
- secret not hardcoded or configured as plaintext;
- generated Env matches usage;
- D1 race/transaction guards;
- logs contain no Google response content;
- map uses live Places data only inside the Google map surface.

**Step 3: Run fresh full gates**

```bash
bun run test
bun run lint
bun run typecheck
bun run build
bun run worker:types:check
bun run worker:dry-run
git diff --check
git status --short --branch
```

Run targeted Playwright map tests if the local browser prerequisites are present. Do not run a live Google test or deploy.

**Step 4: Final commit if review changed code**

Stage only review-fix files and use a concrete conventional commit. Do not create an empty commit.

**Step 5: Finish**

Confirm:

- branch is `feat/google-places-office-anchors`;
- worktree is clean;
- all implementation commits are local;
- nothing was pushed or deployed;
- report exact verification outputs and any external configuration still intentionally absent.
