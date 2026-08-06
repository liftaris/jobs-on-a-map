# Direct Job-Board Data Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Replace JOAM's checked-in production jobs snapshot with browser-loaded Greenhouse, Ashby, and Lever board data backed by a six-hour per-board stale-while-revalidate cache.

**Architecture:** Keep company identity, provider board identifiers, logos, and curated office anchors in a static registry. Provider adapters validate and normalize anonymous public board responses into the existing `Dataset` model; an application-owned Cache Storage data source emits loading, ready, partial, stale, and error states without persisting raw provider payloads. The React search/map UI receives a dataset rather than importing a singleton, while unit and browser suites use a small explicit zero-network fixture.

**Tech Stack:** React 19, TypeScript 6, Vite 8, browser Fetch and Cache Storage APIs, Vitest, Testing Library, Playwright, Bun.

**Design:** `docs/superpowers/specs/2026-08-06-direct-job-board-data-design.md`

**Execution constraints:**

- Do not add a dependency, backend, database, service worker, Cloudflare Worker, API key, or scheduled collector.
- Do not call undocumented/private ATS endpoints.
- Do not persist full descriptions or raw provider payloads.
- Do not add provider live tests, regression-only tests, UI-copy assertions, fixed live job counts, or timing sleeps.
- Existing test coverage should move to a deterministic fixture; it must not contact job-board APIs.
- Current production registry entries remain Greenhouse. Ashby and Lever adapters ship without adding unverified companies or office anchors.

---

### Task 1: Extract the curated company and board registry

**Objective:** Separate JOAM-owned company/office configuration from the production job snapshot while preserving current IDs, ordering, logos, and map geometry.

**Files:**

- Create: `src/data/company-registry.ts`
- Create: `src/test/fixtures/job-dataset.ts`
- Modify: `src/data/types.ts:1-45`
- Modify: `src/data/repository.test.ts:1-44`
- Modify: `src/components/jobs/jobs.test.tsx:1-18`
- Keep temporarily: `src/data/jobs.ts`, `src/data/snapshot.json`

**Step 1: Add provider and registry types**

Extend `JobSource` only if needed; it already contains `greenhouse`, `ashby`, and `lever`. Add the discriminated registry types without weakening `Company` or `Job`:

```ts
export type BoardConfig =
  | { provider: 'greenhouse'; boardToken: string }
  | { provider: 'ashby'; boardName: string }
  | { provider: 'lever'; site: string }

export type CompanyRegistryEntry = Company & {
  board: BoardConfig
}
```

Do not add generic string provider IDs or optional board fields. The discriminant must make invalid provider/config combinations unrepresentable.

**Step 2: Create the production registry**

Move the 20 `Company` records from `src/data/snapshot.json` into `companyRegistry` in their existing order. Add the Greenhouse tokens already reviewed in `docs/data-sources.md`:

```ts
{
  id: 'squarespace',
  name: 'Squarespace',
  domain: 'squarespace.com',
  logoPath: '/logos/squarespace.png',
  office: {
    label: 'NYC office',
    address: '225 Varick Street, New York, NY 10014',
    latitude: 40.7289815,
    longitude: -74.0056638,
  },
  board: { provider: 'greenhouse', boardToken: 'squarespace' },
}
```

Use exact existing office values. Do not geocode, infer, or “correct” addresses in this task.

**Step 3: Create a deterministic fixture dataset**

Build `testDataset` from the registry's `Company` fields and synthetic HTTPS job records. Include:

- at least one job per company so the existing 20-marker geometry remains meaningful;
- two Klaviyo jobs titled `Account Executive, Large Enterprise` and `Account Executive, Mid-Enterprise` for the existing detail/related-listing flow;
- stable inert URLs shaped as `https://example.test/jobs/{companyId}/{fixtureJobId}`;
- a fixed capture/publication date;
- no copied live descriptions or provider payloads.

The fixture is test-only. It must never be selected by the normal runtime path or used as a fallback when live board loading fails; only the explicit browser-test mode at the composition root may select it.

**Step 4: Point existing pure/component tests at the fixture**

Replace imports from `@/data/jobs` or `./jobs` in `repository.test.ts` and `jobs.test.tsx` with `testDataset`. Do not change the behavioral assertions unless they refer to removed production counts or snapshot wording.

**Step 5: Verify focused tests**

Run:

```bash
bun run test:run src/data/repository.test.ts src/components/jobs/jobs.test.tsx
```

Expected: both files pass using the deterministic fixture.

**Step 6: Commit**

```bash
git add src/data/types.ts src/data/company-registry.ts src/test/fixtures/job-dataset.ts src/data/repository.test.ts src/components/jobs/jobs.test.tsx
git commit -m "refactor(data): separate company registry from jobs"
```

---

### Task 2: Implement the three provider adapters behind one contract

**Objective:** Validate and normalize Greenhouse, Ashby, and Lever responses without leaking provider payload shapes into the app.

**Files:**

- Create: `src/data/job-boards/types.ts`
- Create: `src/data/job-boards/validation.ts`
- Create: `src/data/job-boards/location.ts`
- Create: `src/data/job-boards/greenhouse.ts`
- Create: `src/data/job-boards/ashby.ts`
- Create: `src/data/job-boards/lever.ts`
- Create: `src/data/job-boards/adapters.ts`
- Create: `src/data/job-boards/adapters.test.ts`

**Step 1: Write one parameterized adapter-contract test**

Use minimal inert provider fixtures, not copied production responses. For each provider, include one explicit NYC job and one ineligible job. The table should assert only durable normalization behavior:

```ts
it.each([
  ['greenhouse', parseGreenhouseBoard, greenhouseFixture, 'greenhouse:squarespace:123'],
  ['ashby', parseAshbyBoard, ashbyFixture, 'ashby:example:job-1'],
  ['lever', parseLeverBoard, leverFixture, 'lever:example:job-1'],
])('%s maps one eligible job', (_provider, parse, payload, expectedId) => {
  const jobs = parse(payload, fixtureCompany, capturedAt)
  expect(jobs).toHaveLength(1)
  expect(jobs[0]).toMatchObject({
    id: expectedId,
    companyId: fixtureCompany.id,
    sourceUrl: expect.stringMatching(/^https:\/\//),
  })
})
```

Also assert that a generic `Remote - US` location is excluded and unsupported salary/metadata is omitted. Do not snapshot whole payloads or assert implementation-specific error prose.

**Step 2: Run the focused test red**

Run:

```bash
bun run test:run src/data/job-boards/adapters.test.ts
```

Expected: FAIL because adapter modules do not exist.

**Step 3: Define the adapter boundary and shared guards**

Use unknown input and validate at runtime:

```ts
export type BoardSnapshot = {
  cacheKey: string
  companyId: string
  provider: JobSource
  fetchedAt: string
  jobs: Job[]
}

export type BoardAdapter<C extends BoardConfig = BoardConfig> = {
  fetchBoard(config: C, company: Company, signal: AbortSignal): Promise<BoardSnapshot>
}
```

`validation.ts` owns reusable record/string/HTTPS/job guards used by adapters and the cache boundary. `location.ts` owns conservative case-insensitive matching for `New York`, `NYC`, or `Manhattan` across primary and secondary labels. It must not match a generic US-remote role.

**Step 4: Implement pure response parsers**

Each parser must:

- reject a malformed top-level response;
- build a stable namespaced ID from provider board identity plus returned job ID;
- require a non-empty title and HTTPS provider-returned canonical URL;
- retain source location text verbatim;
- set `capturedAt` from the supplied retrieval timestamp;
- map only documented, validated optional fields;
- discard descriptions and all unneeded payload fields.

Mappings:

- Greenhouse: `id`, `title`, `absolute_url`, `location.name`, `first_published`; workplace type `unknown`.
- Ashby: `id`, `title`, `jobUrl`, primary/secondary locations, `publishedAt`, validated `workplaceType`, team, and department.
- Lever: `id`, `text`, `hostedUrl`, documented categories, documented workplace type, and provider timestamp only when its semantics are publication.

Do not fetch Greenhouse job-detail endpoints. Do not map compensation unless the existing `Salary` contract is exactly satisfied by explicit USD annual values; omission is the default.

**Step 5: Implement anonymous fetch wrappers**

Use only documented URLs:

```text
https://boards-api.greenhouse.io/v1/boards/{boardToken}/jobs
https://api.ashbyhq.com/posting-api/job-board/{boardName}
https://api.lever.co/v0/postings/{site}?mode=json
```

Pass `AbortSignal`, check `response.ok`, and throw the original actionable provider/status error. Do not add retries inside an adapter; orchestration owns request sequencing and retry actions.

**Step 6: Run focused tests green**

Run:

```bash
bun run test:run src/data/job-boards/adapters.test.ts
bun run typecheck
```

Expected: adapter tests and typecheck pass.

**Step 7: Commit**

```bash
git add src/data/job-boards
git commit -m "feat(data): add direct job-board adapters"
```

---

### Task 3: Add the versioned Cache Storage boundary

**Objective:** Persist one normalized snapshot per board without coupling orchestration to the browser global or storing raw provider responses.

**Files:**

- Create: `src/data/job-boards/cache.ts`
- Modify: `src/data/job-boards/types.ts`

**Step 1: Define an injectable cache contract**

```ts
export type BoardCache = {
  read(cacheKey: string): Promise<BoardSnapshot | undefined>
  write(snapshot: BoardSnapshot): Promise<void>
  delete(cacheKey: string): Promise<void>
}
```

Export cache schema version `1`, cache name `joam-job-boards-v1`, and a single function that derives the synthetic same-origin request URL from provider and encoded board identifier.

**Step 2: Implement Cache Storage serialization**

`createCacheStorageBoardCache(cacheStorage, origin)` must:

- open the versioned cache lazily;
- store a JSON envelope containing schema version plus normalized `BoardSnapshot`;
- validate schema version, company/provider identity, timestamp, and jobs array on read;
- delete malformed or old-version entries;
- never store raw provider response objects or descriptions.

Keep validation proportional to the cache trust boundary. Reuse job guards from the adapter/data module rather than duplicating field logic.

**Step 3: Verify through typecheck**

Do not add a separate mock-heavy browser Cache API test. Task 4 exercises cache semantics through the `BoardCache` contract, and the live verification checks native Cache Storage.

Run:

```bash
bun run typecheck
```

Expected: PASS.

**Step 4: Commit**

```bash
git add src/data/job-boards/cache.ts src/data/job-boards/types.ts
git commit -m "feat(data): add normalized board cache"
```

---

### Task 4: Implement six-hour stale-while-revalidate orchestration

**Objective:** Aggregate cached and refreshed board snapshots into truthful job-data states while isolating failures per board.

**Files:**

- Create: `src/data/job-boards/data-source.ts`
- Create: `src/data/job-boards/data-source.test.ts`
- Modify: `src/data/job-boards/types.ts`

**Step 1: Write focused state-transition tests**

Use an in-memory `BoardCache`, fake adapters, and an injected `now()`; do not use timers or sleeps. Cover exactly these durable cases:

1. A snapshot younger than six hours emits ready data and never calls its adapter.
2. A stale snapshot emits stale ready data first, then emits refreshed data after a successful adapter result and writes the cache.
3. Failed stale revalidation retains cached jobs and records the board error; uncached failures produce partial ready state when another board succeeds and total error when none succeed.

Collect emitted states from the data source and resolve adapter promises explicitly so ordering is deterministic.

**Step 2: Run the focused test red**

Run:

```bash
bun run test:run src/data/job-boards/data-source.test.ts
```

Expected: FAIL because the data source does not exist.

**Step 3: Define job-data state and source interfaces**

```ts
export type JobDataState =
  | { status: 'loading' }
  | {
      status: 'ready'
      dataset: Dataset
      staleBoardIds: string[]
      errors: BoardError[]
    }
  | { status: 'error'; errors: BoardError[] }

export type JobDataSource = {
  load(signal: AbortSignal, emit: (state: JobDataState) => void): Promise<void>
}
```

A `BoardError` contains company ID, provider, board ID, and original `Error`. It must never contain response bodies that could expose irrelevant provider data.

**Step 4: Implement freshness and aggregation**

Use a fixed six-hour threshold in one exported constant. The browser source must:

- read all configured boards;
- emit fresh cache without fetching;
- emit stale cache immediately and start revalidation;
- wait for never-cached boards before completing cold-start loading;
- preserve stale cache after refresh failure;
- omit an uncached failed board without dropping successful boards;
- emit total error only when no board contributes jobs;
- compute aggregate `capturedAt` from the oldest contributing board retrieval date;
- preserve registry company order and repository title ordering.

A successful refresh writes cache before emitting the replacement state. A failure must never overwrite or delete a valid stale entry.

**Step 5: Serialize requests per provider host**

Run one queue per provider so different hosts may proceed independently while requests to the same host remain serial. Apply a one-second interval between Lever requests. Do not add speculative retry/backoff loops; the user-facing retry action restarts the load.

**Step 6: Run focused tests green**

Run:

```bash
bun run test:run src/data/job-boards/data-source.test.ts
bun run typecheck
```

Expected: state-transition tests and typecheck pass without real network or clocks.

**Step 7: Commit**

```bash
git add src/data/job-boards/data-source.ts src/data/job-boards/data-source.test.ts src/data/job-boards/types.ts
git commit -m "feat(data): load cached boards with revalidation"
```

---

### Task 5: Wire dynamic job-data states into React

**Objective:** Remove the module-level dataset dependency while preserving existing search, URL, map, selection, and detail behavior.

**Files:**

- Create: `src/hooks/use-job-data.ts`
- Create: `src/components/jobs/job-data-boundary.tsx`
- Create: `src/data/source-label.ts`
- Modify: `src/hooks/use-job-search.ts:1-125`
- Modify: `src/App.tsx:1-83`
- Modify: `src/components/layout/app-header.tsx:3-49`
- Modify: `src/components/jobs/job-card.tsx:11-21`
- Modify: `src/components/jobs/desktop-job-detail-panel.tsx:30-35`
- Modify: `src/components/jobs/job-detail-sheet.tsx:66-82`
- Modify: `src/App.test.tsx:1-102`

**Step 1: Add a minimal App boundary test before implementation**

Update `App.test.tsx` to inject a deterministic `JobDataSource` backed by `testDataset`. Add only the two new product-state assertions that are not covered elsewhere:

- loading state is visible while the injected source has not emitted;
- total source failure exposes a retry control and reruns the source when activated.

Do not assert exact copy, class names, provider counts, or cache details in this component test.

**Step 2: Run the App test red**

Run:

```bash
bun run test:run src/App.test.tsx
```

Expected: FAIL because `App` cannot accept a job-data source and has no boundary states.

**Step 3: Implement `useJobData`**

The hook accepts a stable `JobDataSource`, emits `loading` before each load, owns an `AbortController`, ignores updates after cleanup, and exposes `retry()` by incrementing a load generation. It does not read provider URLs or Cache Storage directly.

**Step 4: Make `useJobSearch` dataset-driven**

Change the signature to `useJobSearch(dataset: Dataset)` and construct the repository with `useMemo(() => createJobRepository(dataset), [dataset])`. When a refreshed dataset removes the selected job or focused company, clear invalid state through the existing effects without breaking focus restoration.

**Step 5: Split App into boundary and ready content**

`App` accepts a required `jobDataSource: JobDataSource` prop supplied by the composition root. The outer component calls `useJobData`; a ready-only child calls `useJobSearch(dataset)` so hooks are never conditional.

`JobDataBoundary` renders:

- the shell and a clear loading state;
- partial/stale status when `ready.errors` or `staleBoardIds` are non-empty;
- total error with original actionable messages and retry;
- the existing desktop/mobile workspace when ready.

Do not render fixture fallback jobs on error.

**Step 6: Remove static-snapshot presentation fossils**

- Change the header freshness label from snapshot wording to provider-neutral updated wording.
- Replace the search-bar badge with direct-board/update status.
- Change `JobCard`'s unavailable publication fallback from `Snapshot` to a neutral value.
- Share `sourceLabel(job.source)` between desktop and mobile details; remove mobile's hard-coded `Greenhouse` badge.
- Preserve canonical-link and office-anchor disclaimers.

Tests should identify semantic roles/state, not the new wording.

**Step 7: Run focused tests green**

Run:

```bash
bun run test:run src/App.test.tsx src/components/jobs/jobs.test.tsx src/data/repository.test.ts
bun run typecheck
```

Expected: all existing product flows pass against injected data, plus loading/retry behavior.

**Step 8: Commit**

```bash
git add src/App.tsx src/App.test.tsx src/hooks/use-job-data.ts src/hooks/use-job-search.ts src/components/jobs/job-data-boundary.tsx src/components/jobs/job-card.tsx src/components/jobs/desktop-job-detail-panel.tsx src/components/jobs/job-detail-sheet.tsx src/components/layout/app-header.tsx src/data/source-label.ts
git commit -m "feat(data): render dynamic board data states"
```

---

### Task 6: Add the explicit zero-network browser-test source and remove the production snapshot

**Objective:** Ensure normal local runtime uses direct board APIs while all automated browser tests remain deterministic and quota-free.

**Files:**

- Create: `src/test/fixtures/job-data-source.ts`
- Modify: `src/main.tsx:1-19`
- Modify: `src/vite-env.d.ts`
- Modify: `playwright.config.ts:24-29`
- Modify: `e2e/job-map.spec.ts:78-205`
- Delete: `src/data/jobs.ts`
- Delete: `src/data/jobs.test.ts`
- Delete: `src/data/snapshot.json`

**Step 1: Implement the explicit test source**

`createTestJobDataSource(testDataset)` emits ready synchronously and performs no fetch or Cache Storage access. It lives with test fixtures, outside production adapter modules.

**Step 2: Select the source at the composition root**

In `main.tsx`, use exactly `VITE_JOB_DATA_TEST_MODE === '1'` to choose the test source; otherwise construct the browser source from `companyRegistry`, adapters, and Cache Storage. Do not infer test mode from `MODE`, Vitest, CI, or hostname.

Add only the explicit test-mode variable to `ImportMetaEnv` typing. It is not a credential and does not belong in application-visible status.

**Step 3: Make Playwright explicitly zero-network**

Change the server command to set both test adapters:

```text
VITE_GOOGLE_MAPS_TEST_MODE=1 VITE_JOB_DATA_TEST_MODE=1 /home/kaio/.bun/bin/bun run dev -- --host 127.0.0.1 --port 4173 --strictPort
```

Retain `strictPort` and `reuseExistingServer: false`.

**Step 4: Remove live-count coupling from existing browser selectors**

Keep the durable 20-company marker geometry contract because the registry still has 20 curated anchors. Replace selectors such as `Klaviyo, 2 open jobs` and `View 2 jobs` with company-identity selectors that do not encode the production feed count. Keep the fixture's two related jobs where the workflow specifically needs related-list navigation.

Do not add a new browser regression test for the migration.

**Step 5: Delete production static data**

After no production or test import references `@/data/jobs`, delete `jobs.ts`, `jobs.test.ts`, and `snapshot.json`. Confirm no static snapshot label or fixed 298-job claim remains in source.

**Step 6: Verify no-network suites**

Run:

```bash
bun run test:run
bun run test:e2e
```

Expected: all tests pass using the explicit fixture source; no job-board host is contacted.

**Step 7: Commit**

```bash
git add src/main.tsx src/vite-env.d.ts src/test/fixtures/job-data-source.ts playwright.config.ts e2e/job-map.spec.ts
git rm src/data/jobs.ts src/data/jobs.test.ts src/data/snapshot.json
git commit -m "test(data): isolate suites from live job boards"
```

---

### Task 7: Update product and source documentation

**Objective:** Make the local runtime, source provenance, browser cache limits, and Cloudflare threshold explicit.

**Files:**

- Modify: `README.md:5-86`
- Modify: `docs/data-sources.md:1-42`
- Modify: `docs/superpowers/specs/2026-08-02-job-on-a-map-design.md:19-54,168-203`
- Inspect only: `.env.example`

**Step 1: Update README**

Replace the fixed 298-job snapshot and “no backend/static snapshot” claims with:

- current anonymous Greenhouse production registry;
- Greenhouse/Ashby/Lever adapter support;
- six-hour per-browser cache and stale behavior;
- no job-data key or setup step;
- explicit Playwright test adapter;
- low-traffic Cloudflare Pages compatibility and the future Worker/shared-cache threshold.

Do not claim a fixed current count. Keep Google credential instructions unchanged.

**Step 2: Update source provenance**

Document the provider/board registry, exact official endpoints, canonical URL fields, NYC filter, retrieval timestamps, cache scope, failure behavior, and 2026-08-06 live-probe evidence. Preserve the office-anchor caveat.

**Step 3: Mark original static-data decisions superseded**

Link the original design's static data, synchronous load, and acceptance statements to the new design. Do not rewrite unrelated map or product decisions.

**Step 4: Inspect environment example**

The base branch contains only Google variables. Leave `.env.example` unchanged unless abandoned TheirStack work was merged independently before execution. Never add or copy a TheirStack value.

**Step 5: Verify documentation consistency**

Use `search_files` over `README.md`, `docs`, `src`, and `.env.example` for `298|Static snapshot|static snapshot|VITE_THEIRSTACK|THEIRSTACK`.

Expected: no active production claim or configuration remains; historical/superseded references are clearly labeled if retained.

**Step 6: Commit**

```bash
git add README.md docs/data-sources.md docs/superpowers/specs/2026-08-02-job-on-a-map-design.md
git commit -m "docs: document direct job-board runtime"
```

---

### Task 8: Verify the local live runtime and complete all quality gates

**Objective:** Prove both the deterministic suite and the real anonymous browser path after final edits.

**Files:**

- Modify only if verification finds a root-cause defect in an in-scope file.
- Do not add a committed live-provider test.

**Step 1: Run focused data contracts**

```bash
bun run test:run src/data/job-boards/adapters.test.ts src/data/job-boards/data-source.test.ts src/App.test.tsx
```

Expected: all focused tests pass.

**Step 2: Run repository gates**

```bash
bun run lint
bun run typecheck
bun run test:run
bun run build
bun run test:e2e
```

Expected: every command exits 0. Do not treat provider network state as part of these deterministic gates.

**Step 3: Run one uncommitted live-browser smoke check**

Start the normal local server without `VITE_JOB_DATA_TEST_MODE`:

```bash
bun run dev -- --host 127.0.0.1 --port 4174 --strictPort
```

Using an ephemeral Playwright script or interactive browser session:

1. clear the `joam-job-boards-v1` cache;
2. load `http://127.0.0.1:4174`;
3. verify the loading state resolves to nonzero jobs and all 20 configured Greenhouse boards settle without a job-data credential;
4. verify canonical job links are HTTPS provider-returned URLs;
5. reload within six hours and verify no Greenhouse/Ashby/Lever requests occur because fresh cache is used;
6. inspect one cached entry and confirm it contains normalized fields only, with no description HTML/plain text.

This is verification evidence, not a new test file. Stop the server when complete.

**Step 4: Confirm the production bundle excludes test jobs**

Use `search_files` over `dist` for `example.test|Account Executive, Mid-Enterprise` after the production build.

Expected: no matches. If fixture strings are present, move test-source selection behind a Vite compile-time boundary that Rollup can eliminate; do not accept test jobs in the production bundle.

**Step 5: Review the final diff**

```bash
git status --short
git diff --check a56e55b..HEAD
git diff --stat a56e55b..HEAD
```

Confirm:

- no production snapshot or job-data credential remains;
- no live payload fixture was committed;
- no fixed production count assertion was added;
- no out-of-scope Cloudflare Worker or provider adapter was introduced;
- all changes are confined to the isolated worktree.

**Step 6: Commit any verification fix separately**

Only if required, stage the exact in-scope files named by `git status`, inspect `git diff --cached`, and commit them with `git commit -m "fix(data): complete direct board verification"`.

Do not create an empty final commit.
