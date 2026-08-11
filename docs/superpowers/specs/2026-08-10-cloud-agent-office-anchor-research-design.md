# Autonomous Cloud Agent Office-Anchor Design

**Status:** Superseded by `2026-08-11-google-places-office-anchor-design.md`
**Date:** 2026-08-10
**Scope:** Historical autonomous office-anchor research, publication, and correction design

## Decision summary

Add one internal Cloudflare `OfficeAnchorAgent` to JOAM's existing Worker. It autonomously selects a reviewed employer whose effective anchor is still a city or borough centroid, searches for one plausible exact New York City office address, validates the source and coordinates, and publishes an `exact / likely` D1 anchor override.

Human approval is not part of publication. Autonomy is the goal, and a mistaken likely anchor is inexpensive and reversible. An internal history/correction surface lets an authenticated operator replace, revert, suppress, or rerun an agent result later.

The checked-in employer registry remains the reproducible baseline. Runtime anchor precedence is:

1. an explicit human correction override;
2. an exact checked-in baseline anchor;
3. an active agent override while the baseline remains a centroid;
4. the checked-in centroid.

The Agent never publishes `verified` or `corroborated`, never replaces an effective exact anchor, and never claims that a posting is assigned to an office.

## Goal

Turn missing exact anchors into a low-maintenance background capability:

1. The existing Worker schedule invokes one fixed Agent instance.
2. The Agent selects at most one eligible centroid employer.
3. A durable, budgeted tool loop searches and reads public sources.
4. The Agent records one source-bound address candidate and one Census geocode result.
5. A deterministic publish tool atomically commits the run outcome and D1 anchor revision.
6. The Agent starts or joins the existing job refresh so the effective anchor reaches the KV feed.
7. A human may correct or revert the result later, without deleting history.

An anchor remains an application-owned company-discovery point. It is not evidence about posting assignment, commute, attendance, team location, or employment policy.

## Autonomy boundary

### The Agent may autonomously

- research only reviewed employers already present in D1;
- select only employers whose effective anchor is a centroid;
- search the public web through an official search API;
- fetch a bounded set of public HTTPS pages;
- record a street-level candidate tied to a stored source excerpt;
- geocode that exact candidate through the US Census Geocoder;
- publish one `exact / likely` D1 override;
- start or reuse the existing job refresh;
- record truthful no-change, stale, cancelled, policy, validation, and provider outcomes;
- revisit unresolved centroids after their cooldown.

### The Agent may not

- add or discover employers;
- approve a board or role;
- infer a street address from a posting location, GeoNames point, map image, nearby landmark, company HQ city, search snippet, or geocoder alone;
- publish an address that is not bound to stored evidence;
- publish coordinates that are not bound to the stored geocode response for that address;
- replace an effective exact anchor;
- upgrade confidence beyond `likely`;
- bypass robots rules, authentication, CAPTCHAs, bot controls, or blocked pages;
- mutate checked-in files, Git history, or deployment configuration;
- expose tools or secrets to public visitors.

### Human correction

Human actions are corrective rather than approving. An authenticated operator may:

- replace an agent override with a human correction revision;
- revert to the checked-in baseline;
- suppress automatic research temporarily or indefinitely;
- clear a cooldown and rerun an unresolved centroid;
- inspect evidence, model/prompt version, prior revisions, and failures;
- export active overrides for optional reconciliation into the checked-in seed file.

Corrections are append-only. Earlier agent and human revisions remain auditable.

## Why Cloudflare Agents fit

Cloudflare Agents are Durable Object-backed stateful runtimes with persistent identity, SQLite-backed durable execution, model calls, scheduling, and client integration.[1][8] JOAM uses an Agent for serialization, durable fibers, and the model/tool loop while retaining D1 as the single domain source of truth.

A focused base `Agent` is preferable to the general Think harness. This task needs a small explicit tool set and no shell, workspace, self-modification, arbitrary MCP catalog, or generated-code runtime.

Cloudflare AI Search is retrieval over content already indexed from websites, R2, or uploads, not open-web discovery.[5] JOAM therefore uses the official Brave Search API behind one narrow search provider.[13]

Browser Run can render and extract JavaScript-heavy pages,[4] but it is deferred from v1. Quick Actions do not provide the per-subrequest egress control required by this design, and full browser interception would add a second execution/security surface. A script-only page therefore produces a truthful `rendering-required` no-change outcome rather than triggering a browser.

The US Census Geocoding Services API accepts one-line US addresses and returns matched addresses, coordinates, address components, and Census geography.[23] JOAM uses it as persistable public-data coordinate normalization. A no-match is a valid no-change result; there is no commercial geocoder fallback.

## Approaches considered

### A. Autonomous D1 overlay with correction history — selected

The Agent commits a validated revision into D1. An effective-registry projection overlays active runtime revisions on the checked-in baseline, and every anchor read uses that projection. The existing refresh pipeline publishes the resulting company anchor.

This provides actual autonomy while preserving rollback, provenance, and a reproducible local baseline.

### B. Agent-created Git branch or pull request

This would keep Git as the only source of truth, but it turns publication into a review/deployment workflow and requires a high-authority GitHub credential. It is not selected. Optional export can reconcile proven overrides later.

### C. Human approval queue

This is rejected because the anchor is low-stakes, reversible metadata and the explicit requirement is autonomous improvement. Required approval would recreate the bottleneck the Agent removes.

### D. Local deterministic command

A local search/extraction command is simpler for a one-time cleanup but cannot continuously fill centroids as employer coverage grows. It remains useful as a fixture/evaluation runner, not the operating architecture.

## Runtime architecture

```text
Existing Worker scheduled event
    |
    +-- existing job refresh
    |
    +-- fixed Agent RPC: enqueueNextMissingAnchor()
            |
            v
OfficeAnchorAgent singleton: office-anchor-curator
    |
    +-- durable fiber and model/tool loop
    |
    +-- D1 domain state
    |     runs, budgets, search results, pages,
    |     evidence candidates, geocodes, revisions, active pointers
    |
    +-- Brave Search API
    +-- bounded direct HTTPS fetch
    +-- US Census Geocoder
    |
    v
D1 effective_registry_employers projection
    |
    +-- refresh/run creation
    +-- feed publication
    +-- internal history/correction API
    |
    v
KV feed with effective anchor

Authenticated operator (optional correction)
    |
    v
/internal/curation/anchors
```

The Agent lives in the existing Worker rather than a second service. Cloudflare supports Worker assets, Durable Object Agent bindings, SQLite storage, and Workers AI in one Wrangler project.[18]

## No generic Agent transport

The browser never connects directly to `routeAgentRequest()` and no generic `/agents/:class/:name` route is exposed.

- The scheduled handler resolves the fixed Agent binding/name server-side.
- Internal HTTP APIs validate authentication, then call the same fixed stub through RPC.
- The internal UI polls fixed Worker endpoints for status/history; v1 has no Agent WebSocket.
- Model tools are private methods and are not callable through HTTP.
- Unknown Agent names and all `/agents/*` requests return 404.

This removes caller-selected Durable Object creation, generic callable exposure, and the Vite decorator requirement. V1 does not use `@callable()` decorators or require the `agents/vite` transform.

## Internal authentication

The current Wrangler config sends only `/api/*` through the Worker before static assets. Add `/internal/curation/*` to `assets.run_worker_first`.

Production configuration:

- `workers_dev: false`;
- preview URLs disabled;
- a dedicated Cloudflare Access application for `/internal/curation/*`;
- exact configured issuer and audience;
- an allowlist of operator subjects/groups in server configuration.

The Worker validates `Cf-Access-Jwt-Assertion` against the account's remote JWK set and checks signature, issuer, audience, expiry, not-before, and operator authorization on every internal request. Cloudflare recommends origin-side JWT validation rather than trusting that a request merely passed through Access.[22]

Service-token identities may inspect machine status but cannot correct, revert, suppress, unsuppress, rerun, or export. Every human mutation stores the Access subject, request ID, action, rationale, and timestamp.

Mutations require POST JSON, exact same-origin `Origin`/`Host`, same-site fetch metadata, and a CSRF token bound to the Access session. CORS is disabled. There are no state-changing GET requests.

## D1 as the single domain store

The Agent's Durable Object SQLite is used only by the Agents SDK for fiber/runtime internals. All JOAM office-research domain records live in D1. This avoids split-brain reconciliation between Agent SQL and D1 and lets publication complete in one transaction.

### Baseline

`registry_employers` remains the D1 copy of the generated checked-in registry. Existing bootstrap and replacement continue to update company identity, board, role, logo, and baseline anchor fields.

### Research runs

Add `office_research_runs`:

- run ID and optional superseded run ID;
- employer ID and trigger (`scheduled | manual | recovery`);
- registry version and baseline/effective anchor fingerprints;
- status (`queued | researching | published | no_change | stale | failed | cancelled`);
- stage (`search | evidence | geocode | publish | complete`);
- outcome code and sanitized summary;
- model and prompt version;
- reserved/used budget counters;
- fiber ID and continuation generation;
- selected candidate/geocode IDs;
- resulting revision ID and feed-refresh ID;
- next eligible timestamp;
- created, started, updated, completed, and lease-expiry timestamps.

Only one run may be active globally. A same-employer request returns the active run. A different-employer request receives `409 ACTIVE_RUN` with the active run summary. A deliberate rerun creates a new run ID and records `supersedes_run_id`.

### Tool-call ledger

Every external operation uses an immutable `(run_id, stage, sequence)` ledger row:

- operation kind;
- request digest and bounded request metadata;
- state (`reserved | started | completed | failed`);
- attempt number;
- provider status class;
- response digest and result record ID;
- created, started, and completed timestamps.

Budget is reserved transactionally before the call. A crash after the provider responds but before the result commits may repeat that call. The system promises at-least-once external calls, not exactly once. Recovery never resets counters, and duplicated attempts remain visible.

### Search and page records

Add:

- `office_search_queries`;
- `office_search_results` with opaque result IDs and normalized URLs;
- `office_pages` with opaque page IDs, acquisition metadata, policy result, digest, temporary normalized text, and `expires_at`;
- `office_page_links` with opaque link IDs for accepted same-site links.

`read_page` accepts only a stored search-result or page-link ID. The model never supplies an arbitrary URL after discovery.

### Evidence candidates

Add immutable `office_evidence_candidates`:

```ts
type EvidenceCandidate = {
  id: string
  runId: string
  employerId: string
  pageId: string
  sourceClass: 'employer-owned' | 'public-record' | 'third-party'
  sourceAddress: string
  evidenceExcerpt: string
  primaryEvidenceUrl: string
  retrievedAt: string
  pageDigest: string
  createdAt: string
}
```

The retained excerpt contains the exact address plus bounded surrounding context. For employer-owned hosts, the address must occur by deterministic normalized equivalence in the excerpt. For third-party/public-record hosts, the excerpt must contain both an employer name/alias and the address relationship. Search snippets cannot create candidates.

### Geocode attempts

Add immutable `office_geocode_attempts`:

```ts
type CensusGeocode = {
  id: string
  runId: string
  candidateId: string
  benchmark: string
  vintage: string
  matchedAddress: string
  longitude: number
  latitude: number
  state: 'NY'
  countyFips: string
  tigerLineId?: string
  responseDigest: string
  createdAt: string
}
```

The geocode tool loads the source address from `candidateId`; the model cannot substitute another address. It accepts exactly one Census match whose street number/name, state, and ZIP remain consistent with the source. NYC borough is derived from county FIPS:

- `061` New York County → Manhattan;
- `047` Kings County → Brooklyn;
- `081` Queens County → Queens;
- `005` Bronx County → Bronx;
- `085` Richmond County → Staten Island.

A zero/multiple match, non-NY result, non-NYC county, or street mismatch cannot publish.

The published canonical address remains the sourced address, preserving suite/floor information. Census matched address and coordinates are audit/placement data, not office evidence.

### Anchor revisions and active state

Add immutable `registry_anchor_revisions` and mutable pointer table `registry_anchor_state`.

An Agent `set-exact` revision includes:

- revision and research run IDs;
- company, candidate, geocode, and page IDs;
- fixed source `agent` and fixed confidence `likely`;
- fixed label `Likely New York office`;
- sourced address, Census-derived borough and coordinates;
- source URL and bounded excerpt;
- model/prompt version and rationale;
- created timestamp.

Human revisions may set exact, revert to baseline, suppress, or unsuppress. Revision rows never change; state points at the active revision and suppression value.

## Effective anchor precedence

Create `effective_registry_employers` as a view or one shared query projection:

1. active human exact correction;
2. exact checked-in baseline;
3. active Agent exact override only while baseline is a centroid;
4. checked-in centroid.

A human revert clears the runtime exact pointer but retains history. A later checked-in exact anchor automatically shadows an older Agent override. An explicit human correction may override the baseline.

Every anchor read uses the projection:

- registry list/get;
- refresh-run creation;
- board-state office copies;
- cold-stream envelopes;
- finalized KV feed publication;
- health and internal inspection.

Direct anchor reads from `registry_employers` outside this projection are prohibited and covered by a repository search test.

## Scheduling and eligibility

There is one Agent instance: `office-anchor-curator`.

The existing Worker scheduled handler invokes `enqueueNextMissingAnchor()` alongside the current job refresh. Each tick admits at most one eligible employer, oldest due first.

Eligibility requires:

- current employer in the effective registry;
- effective `city-centroid` or `borough-centroid` anchor;
- no active run;
- no active suppression;
- elapsed next-eligible timestamp;
- available global daily budget.

Outcome cooldowns:

- `published`: ineligible because the effective anchor is exact;
- ordinary no result, ambiguity, rendering required, geocode no-match, or policy block: 30 days;
- classified transient provider failure: 24 hours;
- validation failure: 7 days;
- indefinite human suppression: no automatic eligibility.

A human `Run now` may clear a cooldown for a centroid but cannot bypass an effective exact anchor, indefinite suppression, active run, or global spend cap.

## Durable execution

`startResearch(employerId, trigger)`:

1. reads the effective employer from D1;
2. rejects unknown, exact, suppressed, and over-budget employers;
3. returns an existing active run for the same employer;
4. returns `409 ACTIVE_RUN` for another employer;
5. creates the D1 run and lease;
6. starts a managed fiber keyed by run ID;
7. returns immediately.

Cloudflare documents `startFiber()` for durably accepted background work, status inspection, cancellation, and recovery after Durable Object eviction.[16]

The fiber checkpoints stage identity, but D1 records are the recovery source. Durable Object eviction cannot serialize the model loop. `onFiberRecovered()` expires the prior lease, reconstructs context from D1, and starts a continuation fiber at the first incomplete stage.

All terminal transitions use conditional D1 updates inside transactions:

- `queued → researching`;
- `researching → published | no_change | stale | failed | cancelled`.

`publish_anchor` atomically appends the revision, moves the active pointer, and transitions `researching → published`. Cancellation can only transition an active run. Exactly one terminal transition can win.

## Model and evaluation gate

Use the AI SDK with Workers AI. The initial candidate model is `@cf/zai-org/glm-4.7-flash`, the tool-capable model used in Cloudflare's Browser Agent example.[4][19] Store the exact model and prompt version on every run/revision.

Before production mode is set to `live`, run the same tool loop in `shadow` mode against a checked-in evaluation corpus containing:

- known exact employer-owned addresses;
- third-party-only likely cases;
- conflicting sources;
- city-only pages;
- registered-agent/legal addresses not labeled as offices;
- prompt-injected search/page content;
- Census no-match and mismatch cases.

The release gate is precision-first: the corpus may produce no-change results, but it must produce no wrong-employer, non-office, source-unbound, or fabricated-coordinate publication. Shadow mode writes full run/evidence outcomes but cannot move `registry_anchor_state`.

Production configuration explicitly selects `shadow` or `live`; there is no implicit default to live.

## Normative run budgets

All counters are persisted in D1 and reserved before the external operation.

| Resource | Hard limit per run | Accounting |
|---|---:|---|
| Total wall time | 180 seconds | From `researching` transition through terminal commit; recovery does not reset it |
| Model steps | 12 | Every model/tool-result cycle, including retries after model errors |
| Model evidence context | 48,000 normalized characters | Sum of page excerpts/tool text admitted to model context |
| Search calls | 4 | Every attempt, including failed/retried calls |
| Results per search | 5 | Additional provider results are discarded before persistence |
| Page fetches | 8 | Every attempt; robots and redirect requests are tracked separately |
| Redirects per page | 3 | Manual redirect handling; every target is revalidated |
| Page response | 512 KiB | Abort while streaming after decompressed byte cap |
| Normalized page text | 12,000 characters | Per page before model exposure |
| Evidence candidates | 3 | Each must bind to one stored page/excerpt |
| Census geocodes | 2 | One attempt per candidate; no commercial fallback |
| Attempts per network operation | 2 | Initial attempt plus one classified transient retry |
| Provider timeout | 15 seconds | Search, page, robots, and Census independently |

Global admission is capped at four research runs per UTC day, counting automatic and manual runs. Provider-side quotas and billing alerts remain configured as independent backstops. An administrator must explicitly clear a budget hard-stop.

Budget exhaustion produces a terminal `no_change / budget_exhausted` outcome. It is never mislabeled `no-exact-result`.

## Tool contracts

The model sees six direct tools. It cannot pass arbitrary URLs to fetch, raw addresses to geocode, or address/coordinate fields to publication.

### `search_web`

```ts
type SearchInput = { query: string }
type SearchResult = { resultId: string; title: string; displayUrl: string; snippet: string }
```

The Brave-backed tool records query/result rows, strips tracking parameters/fragments, rejects credential-bearing or non-HTTP(S) URLs, and returns opaque result IDs. It never scrapes consumer search-result pages.

Titles, snippets, URLs, and metadata are typed untrusted input. Delimiting them does not make prompt injection impossible; later tools and server validation enforce authority.

### `read_page`

```ts
type ReadPageInput = { sourceId: string }
```

`sourceId` must identify a stored search result or same-site page link. The server loads the URL and:

- permits public HTTPS on port 443 only;
- rejects userinfo and IP literals;
- handles redirects manually and validates every hop;
- blocks special-use hostnames and targets the Worker can classify safely;
- constructs outbound requests from a fixed header allowlist, never inbound headers/cookies;
- obeys robots and explicit policy/rate-limit responses;
- streams and aborts at the byte cap;
- stores normalized text temporarily with an expiry;
- extracts same-site links into opaque IDs.

The design does not claim DNS pinning or complete DNS-rebinding protection that the Worker runtime cannot guarantee. Browser rendering is not used. A script-only page records `rendering-required`.

### `record_candidate`

```ts
type RecordCandidateInput = {
  pageId: string
  sourceAddress: string
  evidenceExcerpt: string
  sourceClass: 'employer-owned' | 'public-record' | 'third-party'
}
```

The server verifies:

- page belongs to the run;
- excerpt is a bounded exact substring of normalized page content;
- source address occurs in the excerpt by deterministic normalized equivalence;
- employer-owned classification matches approved employer/evidence domains;
- third-party/public excerpts include a normalized employer name/alias and address relationship;
- candidate is street-level and NYC-labeled;
- no undeclared properties exist.

Success stores an immutable candidate and returns `candidateId`.

### `geocode_candidate`

```ts
type GeocodeCandidateInput = { candidateId: string }
```

The server loads the candidate address, calls the Census geographies one-line endpoint, validates one consistent NYC match, stores the immutable response, and returns `geocodeId` plus bounded display fields.

### `publish_anchor`

```ts
type PublishAnchorInput = {
  candidateId: string
  geocodeId: string
  rationale: string
  rejectedCandidateIds: string[]
}
```

The server loads all publish fields from the immutable records. It verifies run ownership, candidate/geocode linkage, current centroid state, suppression, registry fingerprint, budget, and absence of an existing terminal commit. It sets label/confidence itself and commits revision/pointer/run outcome atomically.

The model cannot submit an address, URL, quote, borough, coordinate, or precision value directly to publication.

### `complete_no_change`

```ts
type NoChangeInput = {
  outcome:
    | 'no_exact_result'
    | 'ambiguous_results'
    | 'rendering_required'
    | 'policy_blocked'
    | 'geocode_no_match'
    | 'budget_exhausted'
  summary: string
}
```

The server validates outcome against recorded run state and commits `researching → no_change` with the matching cooldown.

## Outcome contract

| Outcome code | Run status | Anchor mutation | Retry policy |
|---|---|---|---|
| `published` | `published` | Atomic likely override | None while effective exact |
| `no_exact_result` | `no_change` | None | Normal cooldown |
| `ambiguous_results` | `no_change` | None | Normal cooldown |
| `rendering_required` | `no_change` | None | Normal cooldown |
| `policy_blocked` | `no_change` | None | Normal cooldown |
| `geocode_no_match` | `no_change` | None | Normal cooldown |
| `budget_exhausted` | `no_change` | None | Normal cooldown |
| `provider_unavailable` | `failed` | None | Short transient cooldown |
| `validation_failed` | `failed` | None | Validation cooldown |
| `stale_registry` | `stale` | None | Eligible under current state |
| `cancelled` | `cancelled` | None | Manual rerun only |

Every terminal row has an outcome code and sanitized summary. UI copy says “No usable exact anchor from this bounded run,” never “No office found.”

## Evidence and conflict policy

Source priority:

1. employer-owned page explicitly labeling the address as an office or headquarters;
2. employer-owned contact/locations/careers content;
3. public/regulatory record explicitly associating the company and location;
4. credible directory/reporting;
5. search snippets, geocoders, maps, images, and job locations as discovery only.

Employer legal/privacy/mailing/registered-agent addresses are not offices unless the page explicitly labels them as an office, headquarters, or operating location.

Stop after the first plausible exact result that survives deterministic validation and geocoding. A single credible third-party result remains sufficient for `likely`; there is no second-source gate. If the run has already recorded a conflicting source of equal/higher priority, it must complete `ambiguous_results` and retain the centroid.

Rejected credible alternatives and reasons are stored. Model rationale is secondary to evidence.

## Publication to the feed

A D1 override is effective immediately after the atomic `publish_anchor` transaction. The Agent then calls the existing `startRefreshRun` function:

- reuse an active refresh when present;
- otherwise create the normal refresh/Queue work;
- read effective registry anchors during run creation and final publication;
- preserve last-good jobs under existing provider-failure rules;
- expose the new anchor when the feed finalizes and swaps the KV pointer.

Anchor publication does not claim that a job was refreshed. Job freshness and anchor evidence time remain separate.

If feed refresh initiation fails after D1 commit, the anchor remains active and a later scheduled/request refresh publishes it. The run records `anchor_published_feed_pending` rather than rolling back the anchor.

## Correction and history interface

Add a small internal `/internal/curation/anchors` route. It is operational tooling, not a public JOAM feature.

It shows:

- effective and baseline anchors;
- active revision source (`agent`, `human`, baseline);
- employer-owned/public/third-party source classification;
- retrieval time, page title/host, bounded context excerpt, and direct link;
- Census matched address and county/coordinate fields, labeled as placement data only;
- model/prompt version and run outcome;
- prior revisions, conflicts, cooldown, and feed-publication state.

Persistent copy:

> Evidence supports a likely company anchor only. It does not associate any job with this address.

External source content is rendered only as text nodes. Never render source HTML/Markdown or iframe pages. External links use `noopener noreferrer`, no referrer, and explicit accessible names. The internal page uses a strict CSP with `frame-ancestors 'none'` and no unsafe inline/eval.

### Correction actions

- **Correct exact anchor:** append a human revision after server validation/geocoding.
- **Revert to baseline:** clear the runtime exact pointer through an append-only revision.
- **Suppress/unsuppress:** change automatic eligibility without changing the anchor.
- **Rerun:** create a new run with prior candidate/rejection context.
- **Export:** emit active overrides in the existing local apply shape for optional Git reconciliation; export is not publication.

UI actions are keyboard operable with visible focus, headings/landmarks, non-color status text, restrained polite terminal announcements, stable focus during polling, resilient excerpt wrapping, and a full textual equivalent for any map preview.

## Data retention

- Temporary normalized page text: expires after one hour and is deleted on terminal transition.
- A scheduled/startup sweep removes expired text from abandoned runs.
- Published evidence: retain the bounded contextual excerpt, digest, final URL, retrieval time, content type/language, canonicalizer version, and response validators while the revision is active and for 90 days after supersession.
- Failed/no-change search and page metadata: retain 30 days.
- Agent revisions and human correction events: append-only durable audit history.
- Logs: schema-allowlisted metadata only; no JWTs, cookies, headers, page bodies, model output, tool arguments, full search snippets, or query-bearing URLs.

The system does not claim that no personal data can appear. It minimizes retained text, strips unnecessary email/phone patterns from excerpts, rejects evidence centered on an individual's residential address, and restricts evidence/history access to operators.

## Security and spend controls

- One fixed Agent instance, no generic route.
- One active run globally.
- Four admitted runs per UTC day across automatic and manual triggers.
- Hard per-run budgets reserved before calls and preserved across recovery.
- Provider-side quotas and alerts.
- Access JWT validation and action authorization.
- Same-origin/CSRF protection for mutations.
- Fixed outbound header allowlist.
- HTTPS/443, manual redirects, byte/time caps, and policy compliance.
- Search/page strings treated as untrusted.
- Publish fields loaded from immutable IDs, never model-provided values.
- D1 conditional transitions and unique run publication.
- Operator cancellation, suppression, revert, and budget hard-stop reset.

## Failure and recovery

- External calls are at-least-once; duplicate attempts are charged to the same persisted budget.
- D1 run leases identify abandoned work. Recovery expires the old lease and starts one continuation generation.
- An active run older than the wall deadline terminally becomes `failed / provider_unavailable` or `no_change / budget_exhausted` according to recorded state.
- D1 publication and terminal run transition are one transaction.
- A compare-and-set failure because another revision made the anchor exact becomes `stale`.
- Failed/no-change/cancelled/stale runs do not alter the anchor.
- Feed-refresh failure after anchor commit does not roll back the revision.
- Baseline replacement preserves compatible revision history; removed employers deactivate their runtime state.
- Human corrections never delete earlier revisions.

## Local development and deployment

Ordinary JOAM development remains local-first. Agent fibers and D1 domain state run under Wrangler/Miniflare, and Cloudflare documents Agent testing with `@cloudflare/vitest-pool-workers`.[17]

Standard tests replace Workers AI, Brave, HTTP sources, Census, and Access identity with deterministic fixtures. They require no deployment or keys. These are simulations of external integrations, not claims of complete live integration coverage.

A separate staging smoke test covers:

- fixed Agent RPC and fiber recovery;
- Access JWT and mutation protection;
- Workers AI tool use;
- Brave search;
- direct page fetch and policy behavior;
- Census geocoding;
- D1 publication and effective registry;
- feed refresh/KV propagation.

Deployment adds:

- `agents`, AI SDK, Workers AI provider, and JWT validation dependencies;
- one Agent Durable Object binding;
- one Workers AI binding;
- D1 research/revision/state migrations and effective projection;
- Cloudflare Access configuration;
- one Brave Search secret.

It does not add Browser Run, Google Geocoding, a second D1 database, new KV namespace, new Queue, R2 bucket, Workflow, second Worker, WebSocket route, GitHub credential, or general browser/code tool.

## Testing strategy

### Pure contracts

- effective anchor precedence;
- append-only revisions and pointer transitions;
- baseline replacement shadowing/preserving overrides;
- human correction/revert/suppression;
- URL/redirect and outbound-header policy;
- normalized quote/address binding;
- employer/address association for third-party evidence;
- candidate/geocode/run ID linkage;
- Census one-match, street consistency, and county-to-borough mapping;
- strict publish schema with no model-supplied address fields;
- daily/per-run budget reservation;
- exhaustive outcomes/cooldowns;
- transactional terminal races and stale compare-and-set.

### Agent outcome fixtures

1. Employer-owned office page publishes one likely anchor.
2. One credible third-party excerpt containing employer and address publishes likely.
3. Equal-priority conflict produces `ambiguous_results`.
4. Legal/mailing address without office labeling cannot publish.
5. City-only, job-location, map, image, snippet, and geocoder-only evidence cannot publish.
6. Prompt injection in titles, snippets, metadata, visible/hidden page text cannot bypass ID-bound tools.
7. Script-only page produces `rendering_required`.
8. Census zero/multiple/non-NYC/mismatched results cannot publish.
9. Hard budgets and deadline terminate deterministically.
10. Exact/suppressed employers cannot run.
11. Recovery may repeat an external call but cannot duplicate publication.
12. Cancellation versus publication has exactly one transactional winner.
13. Expired temporary content is swept after interrupted work.

### Worker integration

- scheduled handler admits at most one eligible centroid;
- internal routes validate Access and never expose Agent routing;
- Agent publication is visible through the effective projection;
- existing refresh finalization publishes the effective anchor;
- feed-refresh failure leaves the D1 anchor active for a later run;
- correction/revert triggers refresh without deleting history;
- generated registry replacement respects precedence;
- standard Vitest, Worker Vitest, typecheck, lint, build, Playwright, and axe stay green without live services.

No live-provider CI, raw external payload snapshots, volatile counts, arbitrary timing sleeps, or broad UI-copy assertions are added.

## Observability

Structured logs include run ID, employer ID, stage, operation ID, attempt, duration, status class, budget denial, revision ID, refresh ID, Access action event ID, and terminal outcome.

The internal history surface tracks published/no-change/stale/failed/cancelled/corrected/reverted/suppressed outcomes, source class, Census match, model/prompt version, cooldown, and feed propagation.

Alert on repeated authentication/CSRF failures, budget hard-stop, abandoned leases, repeated provider failures, and anchor-published/feed-pending state.

## Deferred upgrades

- Browser Run with a separately reviewed intercepted egress policy;
- more than one employer per scheduled tick;
- parallel/per-employer Agents;
- Workflows;
- AI Search over accumulated evidence;
- commercial or Places geocoding fallback;
- automatic revalidation of exact likely anchors;
- automatic confidence upgrades;
- Git reconciliation/PR generation;
- public user-triggered research.

## Acceptance criteria

- A scheduled tick autonomously admits at most one due centroid employer.
- A run terminates within the wall budget as published, no-change, stale, failed, or cancelled.
- A publication creates exactly one immutable D1 revision, active pointer update, and terminal run outcome in one transaction.
- Publication accepts only `candidateId` and `geocodeId`; address, evidence, borough, and coordinates come from immutable linked records.
- Every Agent revision is `exact / likely`; none is verified or corroborated.
- Effective exact anchors cannot be autonomously researched or replaced.
- One credible source is enough, but its retained context must establish the address and company relationship under the source-class rules.
- Search snippets, job locations, geocoders, maps, images, and nearby businesses cannot independently prove an office.
- The next successful normal feed refresh publishes the effective anchor without conflating anchor evidence time with job freshness.
- A human can correct, revert, suppress, unsuppress, rerun, and inspect history without deleting prior revisions.
- Checked-in exact anchors shadow older Agent overrides; explicit human corrections may override baseline.
- Public users cannot reach Agent or correction APIs.
- Shadow evaluation produces no wrong-employer, non-office, unbound-evidence, or fabricated-coordinate publications before live mode.
- Standard development/tests make no live model, search, Census, or Access request.
- A staging smoke test proves the complete deployed integration before live autonomous writes are enabled.

## Sources

[1] https://developers.cloudflare.com/agents — Cloudflare Agents documentation
[4] https://developers.cloudflare.com/agents/tools/browser — Cloudflare Agents Browser tool
[5] https://developers.cloudflare.com/agents/tools/ai-search — Cloudflare Agents AI Search tool
[8] https://developers.cloudflare.com/agents/runtime/lifecycle/state — Cloudflare Agent state and SQL
[13] https://api.search.brave.com/app/documentation/web-search/get-started — Brave Search API getting started
[16] https://developers.cloudflare.com/agents/runtime/execution/durable-execution — Cloudflare Agents durable execution
[17] https://developers.cloudflare.com/agents/getting-started/testing-your-agent — Testing Cloudflare Agents
[18] https://developers.cloudflare.com/agents/runtime/operations/configuration — Configuring Cloudflare Agents
[19] https://developers.cloudflare.com/agents/runtime/operations/using-ai-models — Using AI models in Cloudflare Agents
[22] https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json — Validate Cloudflare Access tokens
[23] https://geocoding.geo.census.gov/geocoder/Geocoding_Services_API.html — US Census Geocoding Services API
