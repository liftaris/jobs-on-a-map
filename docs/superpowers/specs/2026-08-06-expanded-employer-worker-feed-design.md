# Expanded employer Worker feed design

**Status:** Implemented; exact-address publication gate superseded on 2026-08-07
**Date:** 2026-08-06
**Supersedes:** The acquisition, browser-cache, Manhattan-only eligibility, fixed-registry-size, and Cloudflare-deferred decisions in `2026-08-06-direct-job-board-data-design.md` and `2026-08-02-job-on-a-map-design.md`
**Superseded by:** `2026-08-07-scalable-confidence-tiered-employer-anchors-design.md` for address confidence, centroid fallbacks, generated-registry publication, and optional logos.

## Goal

Replace JOAM's arbitrary 20-company browser-direct job-board runtime with a local-first Cloudflare Worker that publishes an auditable, progressively streamed feed of current five-borough extended-technology jobs from approved employers in any sector.

An employer is publishable only after separate review establishes all of the following:

1. a documented anonymous Greenhouse, Ashby, or Lever board;
2. at least one current job that passes the five-borough and extended-technology classifiers;
3. employer-owned evidence for an exact New York City office address;
4. reviewed coordinates for that address;
5. a local logo with reviewable provenance; and
6. verification dates and source evidence recorded in the checked-in registry.

The resulting coverage is uncapped, but it is not internet-wide. JOAM covers every employer that passes the gates within a named, pinned candidate universe and curation run.

## Product invariants

The Worker migration changes acquisition and density handling, not JOAM's truth or interaction contracts.

- A posting's provider location determines five-borough eligibility. It does not prove assignment to the curated office.
- The employer-owned address is an application-owned map anchor. It does not establish commute, attendance, team location, or hybrid policy.
- Canonical provider posting links remain authoritative for current availability and full details.
- Salary, experience, benefits, attendance, commute, and freshness are never inferred.
- The desktop keeps one result/detail rail and a persistent Google map. Mobile keeps full list/map modes.
- Sticky, collapsible company groups, search, URL state, job details, exact office points, Street View, Aerial View, focus restoration, reduced motion, and 320 px layouts remain supported.
- No anonymous numeric clusters are introduced. Every low-zoom map control remains company-identifiable.

## Scope

### Included

- One module Worker serving Vite assets and same-origin `/api/jobs/*` routes.
- Local Miniflare simulations for Assets, D1, KV, Queues, and scheduled handlers.
- A checked-in approved-employer registry and local curation commands.
- Greenhouse, Ashby, and Lever ingestion using the existing strict adapters.
- A versioned five-borough location classifier.
- A versioned deterministic extended-technology role classifier.
- D1 run, board, current-job, role-provenance, and publication state.
- One Queue message per approved board with at-least-once-safe processing.
- A deterministic versioned NDJSON publication in KV.
- Warm KV streaming and resumable cold D1 streaming.
- Incremental browser parsing and stable append-only dataset growth.
- Low-zoom identity-aware multi-logo stacks and high-zoom individual markers.
- Reproducible local migrations, bootstrap, refresh, test, and smoke commands.

### Excluded

- Cloudflare deployment, authentication, account IDs, remote resource creation, or remote bindings.
- Durable Objects, Workflows, WebSockets, or a second Worker.
- Paid aggregators, TheirStack runtime use, or visitor-triggered broad discovery.
- Workday, Gem, private APIs, authenticated ATS feeds, HTML scraping, or anti-bot bypasses.
- Automatic office discovery, automatic geocoding approval, or job-to-office assignment.
- Provider descriptions, raw payloads, application data, recruiter details, EEO fields, or unsupported compensation data.
- LLM role classification.
- Fixed company or job totals as a product or test contract.

## Runtime architecture

```text
Browser
  ├─ static Vite assets ───────────────────────────────┐
  └─ GET/POST /api/jobs/*                             │
                                                       ▼
                                              one Cloudflare Worker
                                               │       │       │
                                               │       │       └─ Assets binding
                                               │       └───────── KV: published NDJSON
                                               ├───────────────── D1: run/current state
                                               └───────────────── Queue: one board/message
                                                                    │
                                                                    ▼
                                                         public ATS adapters
```

The Worker is the only production job-data network boundary. The browser never calls Greenhouse, Ashby, or Lever directly. The existing provider parsers remain shared TypeScript modules and continue to discard raw descriptions and unsupported fields before any persistence boundary.

### Cloudflare project shape

- `worker/index.ts`: module Worker handlers for `fetch`, `queue`, and `scheduled`.
- `wrangler.jsonc`: one local-first Worker configuration.
- `worker-configuration.d.ts`: Wrangler-generated binding/runtime types; never hand-edited.
- `migrations/`: ordered D1 migrations.
- `src/data/`: shared normalized types, provider adapters, classifiers, registry, and feed protocol.
- `src/data/worker-client/`: browser NDJSON source and parser.
- `scripts/curation/`: local-only discovery, evidence, and bootstrap tooling.

The 2026-08-06 package contract is `@cloudflare/vite-plugin` 1.51.0, Wrangler 4.119.0, `@cloudflare/workers-types` 5.20260804.1, and `@cloudflare/vitest-pool-workers` 0.20.2. The Vite plugin supports Vite 8 and runs Worker code in workerd during `vite` development. Version ranges may advance, but config and generated types are validated against the installed Wrangler schema.

`wrangler.jsonc` uses:

- `main: "worker/index.ts"`;
- `compatibility_date: "2026-08-06"`;
- `compatibility_flags: ["nodejs_compat"]`;
- Assets binding `ASSETS`, SPA not-found handling, and `/api/*` routed through the Worker first;
- D1 binding `DB` with migrations under `migrations/`;
- KV binding `JOB_FEED`;
- Queue producer `JOB_REFRESH_QUEUE` and a serial local consumer;
- six-hour scheduled trigger `0 */6 * * *` as a deployable later target;
- structured Workers observability; and
- no account ID, remote resource ID, or `remote: true` binding.

The Vite plugin persists local binding state under `.wrangler/state`. `bun run dev` must work after local migration/bootstrap without `wrangler login` or Cloudflare credentials.

## Approved-employer registry

The checked-in registry is the product trust boundary. Runtime requests cannot add employers, mutate evidence, guess tenant slugs, geocode addresses, or discover boards.

Each entry contains:

```ts
type ApprovedEmployer = {
  id: string
  name: string
  domain: string
  logo: {
    path: string
    sourceUrl: string
    verifiedAt: string
  }
  office: {
    label: string
    address: string
    borough: NycBorough
    latitude: number
    longitude: number
    evidence: Array<{
      url: string
      kind: 'office' | 'headquarters' | 'careers' | 'corporate'
      verifiedAt: string
    }>
  }
  board: BoardConfig & {
    sourceUrl: string
    verifiedAt: string
  }
  locationOverrides?: Array<{
    label: string
    borough: NycBorough
    reason: string
    reviewedAt: string
  }>
  roleOverrides?: Array<{
    providerJobId: string
    decision: 'include' | 'exclude'
    roleFamily?: RoleFamily
    reason: string
    reviewedAt: string
  }>
}
```

Evidence URLs and dates are data, not decoration. They stay out of normal product UI but remain inspectable in source and curation reports. Pending and rejected candidates remain outside the production registry with explicit reasons such as `board-unverified`, `no-current-eligible-role`, `exact-address-missing`, `office-source-missing`, `logo-source-missing`, or `coordinates-unreviewed`.

## Auditable curation pipeline

Discovery is a local command and never a visitor request or broad deployed cron crawl.

### Candidate sources

1. The latest complete official Department of Labor LCA disclosure plus its matching worksite file. The pipeline joins by case number, uses New York, Kings, Queens, Bronx, and Richmond counties, deduplicates case IDs, and does not sum cumulative quarterly releases.
2. A pinned Common Crawl index for already-indexed public Greenhouse and Ashby tenant URLs.
3. Exact employer-owned careers links for Lever, whose host is not a useful Common Crawl tenant universe.

Every source manifest records source URLs, retrieval date, digest, record layout or crawl collection, parser version, and filtering rules. DOL and crawl records can nominate a candidate but cannot approve its board, role, office, coordinates, or logo.

### Review flow

1. Normalize and deduplicate candidate employer identities offline.
2. Verify one exact supported public ATS identifier without slug brute force.
3. Normalize jobs and apply the location and role classifiers.
4. Retain candidates with a current eligible role for office review.
5. Record employer-owned exact-address evidence.
6. Review geocoded coordinates manually.
7. record an official logo source and add the local asset.
8. Add only complete entries to the approved registry.

Fuzzy matches nominate only. No automation step can cross the human approval boundary.

## Five-borough location classifier

The classifier is deterministic and versioned. It returns one of:

```ts
type NycBorough = 'manhattan' | 'brooklyn' | 'queens' | 'bronx' | 'staten-island'

type LocationDecision =
  | { eligible: true; borough: NycBorough; ruleId: string; ruleVersion: string; label: string }
  | { eligible: false; ruleId: string; ruleVersion: string }
```

Rules are ordered from strongest structured evidence to exclusions:

1. Explicit reviewed label override for the employer/board.
2. An official five-borough ZIP in the provider label.
3. Explicit city, borough, or county aliases:
   - Manhattan, New York City, NYC, New York, NY, and New York County;
   - Brooklyn and Kings County;
   - Queens, Queens County, and Long Island City;
   - Bronx, Bronx County, and The Bronx;
   - Staten Island and Richmond County.
4. Explicit exclusions for Remote - New York, New York State, generic state-only labels, New Jersey, broad New York metro labels, Nassau/Suffolk/non-NYC Long Island, and ambiguous bare `New York` state text.

The classifier never expands a generic remote or metro label into NYC. An eligible remote or hybrid posting still does not establish office attendance.

## Extended-technology role classifier

D1 may retain every normalized five-borough job. KV publishes only jobs included by the role classifier or a reviewed override.

```ts
type RoleFamily =
  | 'engineering'
  | 'data-ai'
  | 'infrastructure-sre-devops'
  | 'security'
  | 'it-qa'
  | 'product'
  | 'product-ux-design'
  | 'solutions-architecture-engineering'
  | 'technical-support'

type RoleDecision = {
  eligible: boolean
  roleFamily?: RoleFamily
  ruleId: string
  ruleVersion: string
}
```

The classifier uses normalized title, team, and department only. Ordered high-confidence exclusions run before includes. It explicitly rejects physical security, product marketing, graphic/fashion/brand-only design, nontechnical customer support, recruiting/talent, and unrelated building/civil/mechanical roles. Ambiguous keyword-only matches remain excluded unless a checked-in reviewed override records a reason.

Published eligible jobs carry `roleFamily`, `roleRuleId`, and `roleRuleVersion`. D1 retains the same provenance for excluded jobs so curation can audit false positives and false negatives without reading descriptions.

## D1 model

### `refresh_runs`

One row per logical refresh:

- opaque run ID;
- state: `queued`, `running`, `completed`, `partial`, or `failed`;
- expected, settled, successful, and failed board counts;
- created, started, completed, and published timestamps;
- publication key/version; and
- initiating source: `request`, `scheduled`, `bootstrap`, or `test`.

Only one active run may exist. Concurrent refresh requests return that run rather than duplicating queue work.

### `board_runs`

One row per approved board per run:

- run ID, company ID, stable registry sequence, provider, and board identifier;
- state: `queued`, `running`, `succeeded`, or `failed`;
- attempt/lease timestamps for at-least-once handling;
- fetched timestamp and normalized five-borough job count; and
- sanitized error code/message.

The `(run_id, company_id)` key and compare-and-set transitions make duplicate Queue delivery idempotent. A terminal board row is never processed again.

### `board_state`

One row per approved board:

- last attempt and outcome;
- last successful complete fetch;
- last-good run ID; and
- last sanitized error.

A failure updates attempt/error fields but preserves last-good state.

### `jobs`

One row per stable provider job ID:

- company/provider/board identity;
- normalized title, source location, optional team/department/workplace/publication fields;
- canonical HTTPS source URL;
- five-borough decision and rule provenance;
- role decision and rule provenance;
- first-seen, last-seen, captured, and active state.

Descriptions, raw payloads, inferred salary, and application data are absent. On a successful complete board fetch, one transaction upserts the returned normalized jobs and marks previously active jobs from that board inactive when they were not observed. A failed, timed-out, or malformed board fetch cannot deactivate or overwrite last-good jobs.

### `publication_state`

A singleton row records the currently published KV key, feed schema version, source run ID, generated timestamp, and company/job totals for operational inspection. D1 is the curation/run source of truth; KV is the read-optimized publication layer.

## Refresh lifecycle

### Starting a run

`POST /api/jobs/refresh`, the scheduled handler, and local bootstrap call the same idempotent function:

1. Return the existing active run if one exists.
2. Create a run and one queued `board_runs` row for each approved registry entry.
3. Send one serializable Queue message `{ runId, companyId }` per board.
4. Mark the run running and return its ID.

No request-scoped state is stored in module globals. Every Promise is awaited, returned, or passed to `ctx.waitUntil()`.

### Queue consumer

For each message:

1. Resolve the approved registry entry by company ID. Unknown IDs fail closed.
2. Claim the queued board row idempotently.
3. Apply Lever's provider pacing policy.
4. Run the complete board operation behind a 15-second child abort deadline.
5. Validate the complete normalized snapshot.
6. Apply location and role classification.
7. Commit the successful snapshot and last-good state transactionally, or record a sanitized failure without altering active jobs.
8. Mark the board terminal.
9. Attempt run finalization.

Retries are safe because terminal rows no-op and successful job application is transactional. Queue messages carry plain serializable data only.

### Finalization and publication

The consumer that observes every board terminal atomically claims finalization. It reads active eligible jobs and approved employer metadata in stable registry, title, and job-ID order. It writes one validated NDJSON stream to `JOB_FEED` and updates `publication_state` only after the KV write succeeds.

A partial run can publish because failed boards retain their last-good active jobs. A run with no publishable company data is failed and leaves the prior KV feed untouched.

## NDJSON feed protocol

The feed media type is `application/x-ndjson; charset=utf-8`. Every line is independently JSON-parseable and schema-validated.

### Header

```ts
type FeedHeader = {
  type: 'feed'
  schemaVersion: 1
  runId: string
  generatedAt: string
  status: 'complete' | 'partial'
}
```

### Company envelope

```ts
type CompanyEnvelope = {
  type: 'company'
  schemaVersion: 1
  sequence: number
  company: Company
  jobs: PublishedJob[]
  markerJobCount: number
  source: {
    provider: BoardProvider
    boardId: string
    lastGoodAt: string
    state: 'fresh' | 'retained'
  }
}
```

The envelope is self-contained, enabling the browser to render a company group and marker immediately. Jobs include role provenance and no unsupported fields.

### Error, continuation, and completion

Cold streams may include sanitized board error records. A bounded cold response that reaches its polling/subrequest budget emits a continuation record with `{ runId, afterSequence }` and closes. The browser reconnects automatically with that cursor. A completed response emits a completion record with final company/error counts.

The browser rejects unknown record types, undeclared keys, duplicate sequences, duplicate company/job IDs, cross-company jobs, count mismatches, malformed URLs/timestamps, and schema-version drift.

## Warm and cold delivery

### Warm path

When the current KV feed exists, `GET /api/jobs/feed` calls `JOB_FEED.get(key, { type: "stream" })` and returns that `ReadableStream` directly with no full-feed buffering. If a refresh is due or explicitly requested, the last-good feed remains stable until the complete replacement is published.

### True cold path

When KV has no current feed:

1. start or reuse a D1 refresh run;
2. return a chunked NDJSON response immediately;
3. emit a header;
4. poll D1 at a bounded interval for terminal `board_runs` after the supplied sequence;
5. emit append-only company envelopes as boards settle;
6. emit sanitized errors for failed boards without retained data; and
7. complete, or emit a continuation cursor before the request's D1/subrequest budget is exhausted.

The delay and poll budget are injected into tests. Automated tests use deterministic fake clocks and never real timing sleeps. Queue processing continues if the browser disconnects.

## Browser data source

Production uses one same-origin streaming source. The old Cache Storage and direct provider source are removed from production.

The parser maintains company envelopes by stable sequence. After each accepted company line it emits a new immutable `Dataset` containing all previously accepted companies/jobs plus the new envelope. Existing selected/focused IDs therefore remain stable as the partial dataset grows.

The initial shell remains in loading state until the first company envelope or terminal empty/error record. Search, list groups, and markers then render incrementally. The visible result count may update, but the polite screen-reader count announcement fires only for a settled feed, avoiding one announcement per company line.

Warm feed replacement is atomic at the publication boundary. The browser never overlays destructive refresh fragments onto last-good data.

## Map density model

### High zoom

Render existing individual logo + matching-job-count controls and inert exact-coordinate office points. The current deterministic collision/fan-out layout remains the final individual-marker placement step.

### Low zoom

Group settled visible office anchors in screen space. Every group is split into deterministic sibling stacks with a small fixed maximum membership. A stack:

- visibly renders every member logo and associated count;
- has an accessible name enumerating every represented company and job count;
- never uses `+N`, a number-only circle, or an anonymous cluster identity;
- expands to individual markers on click or Enter; and
- collapses on Escape, restoring focus to the originating stack.

True co-tenants retain their distinct exact points and identities. Grouping never changes office provenance.

### Keyboard model

One settled visible marker or stack has `tabIndex=0`; every other visible node has `tabIndex=-1`. Arrow keys move the roving entry among visible controls. If pan, zoom, expansion, or incoming data removes the active node, focus transfers deterministically to a visible successor or the labeled map region. Offscreen nodes never enter keyboard order.

Stack creation, sibling splitting, ordering, expansion, and focus restoration are deterministic under randomized input order. Real browser rectangles remain non-overlapping and within map/control bounds at desktop, representative mobile, and 320 px.

## Local-first operation

A fresh checkout requires only Bun and local Google test mode for full zero-network automated verification.

```bash
bun install
bun run worker:types
bun run db:migrate:local
bun run db:bootstrap:local
bun run dev
```

The bootstrap creates local D1 state and can publish a deterministic empty feed without contacting providers. A separate explicit local refresh command may contact only the reviewed public ATS boards. Standard tests use controlled adapters and make no ATS, Google, or remote Cloudflare requests.

No command in the default local workflow authenticates, provisions, or deploys. A deployment dry run is permitted only when the installed Wrangler command demonstrably performs local build/config validation without authentication or resource creation.

## Testing strategy

Tests prove durable contracts, not historical bugs or volatile totals.

### Pure contracts

- all five borough aliases, official ZIPs, reviewed overrides, and high-risk exclusions;
- one cohesive case per role family plus high-risk exclusions and ambiguous default exclusion;
- registry evidence/schema validation;
- deterministic NDJSON encode/parse/validation;
- low-zoom stack grouping, sibling splitting, input-order determinism, expansion identity, and bounds.

### Worker-runtime contracts

- D1 run creation is idempotent;
- duplicate Queue delivery is harmless;
- successful complete boards deactivate missing prior jobs;
- failure/timeout/malformed snapshots retain last-good jobs;
- finalization and KV replacement happen once;
- KV warm responses remain streams;
- cold responses append companies, emit continuation before budget, and resume without duplicates;
- local empty-feed bootstrap works with real Miniflare bindings.

### Component/browser contracts

- companies and markers appear incrementally;
- focused/selected entities remain stable as the dataset grows;
- screen-reader counts do not announce every partial line;
- identity stacks enumerate companies/counts, expand, arrow-navigate, collapse, and restore focus;
- geometry is non-overlapping at desktop, mobile, and 320 px;
- standard Vitest/Playwright remain zero-network; and
- axe has no serious or critical findings.

No provider-live CI tests, raw external snapshots, fixed production counts, broad UI snapshots, CSS class assertions, or arbitrary sleeps are added.

## Security, privacy, and failure policy

- External ATS JSON is untrusted and fully validated before D1 or KV persistence.
- Raw parser errors and response fragments never cross the provider boundary.
- Errors exposed to the browser are sanitized and contain no credentials or query-bearing provider URLs.
- No secrets are stored in source or `wrangler.jsonc`.
- Bindings are accessed through generated `Env` types.
- Large feed responses are streamed; raw provider responses are bounded by the 15-second operation deadline and discarded after normalization.
- Request state is never module-global.
- Every async operation is awaited, returned, or tracked with `ctx.waitUntil()`.
- Worker logs are structured JSON and omit descriptions, raw payloads, and personal/application data.
- A failed refresh never destroys the last-good published feed.

## Documentation and coverage language

README and `docs/data-sources.md` must describe the Worker, local bootstrap, five-borough and role rules, checked-in evidence boundary, shared publication, and exact local commands. They must not claim a fixed company/job count or internet-wide completeness.

The accurate coverage statement is:

> JOAM publishes every reviewed employer in its pinned candidate universe that currently passes the supported-board, five-borough extended-technology role, exact employer-owned office evidence, reviewed-coordinate, and local-logo gates as of the registry manifest date.

## Primary references

- Cloudflare Workers Vite plugin: <https://developers.cloudflare.com/workers/vite-plugin/>
- Cloudflare Workers best practices: <https://developers.cloudflare.com/workers/best-practices/workers-best-practices/>
- Wrangler configuration: <https://developers.cloudflare.com/workers/wrangler/configuration/>
- Cloudflare D1: <https://developers.cloudflare.com/d1/>
- Cloudflare Queues: <https://developers.cloudflare.com/queues/>
- Workers KV: <https://developers.cloudflare.com/kv/>
- Greenhouse Job Board API: <https://developers.greenhouse.io/job-board.html>
- Ashby public Job Postings API: <https://developers.ashbyhq.com/docs/public-job-posting-api>
- Lever Postings API: <https://hire.lever.co/developer/documentation>
- DOL OFLC disclosure data: <https://www.dol.gov/agencies/eta/foreign-labor/performance>
