# Autonomous Cloud Agent Office-Anchor Design

**Status:** Proposed for Kaio's review
**Date:** 2026-08-10
**Scope:** Autonomous office-anchor research, publication, and correction

## Decision summary

Add one internal Cloudflare `OfficeAnchorAgent` to JOAM's existing Worker. It autonomously finds reviewed employers whose effective anchor is still a city or borough centroid, searches for one plausible exact New York City office address, validates the source and coordinates, and publishes the result as an active D1 anchor override.

Human approval is not part of the publication path. Autonomy is the product goal, and an incorrect likely anchor is inexpensive and reversible. An internal history/correction surface lets a human replace or revert an agent result later.

The checked-in employer registry remains the reproducible baseline. Runtime truth becomes:

1. an explicit human correction override, when present;
2. an exact checked-in baseline anchor;
3. an active agent-published override for a baseline centroid;
4. the checked-in centroid.

Agent results always publish as `exact / likely`. The Agent never upgrades an anchor to `verified` or `corroborated`, never replaces an effective exact anchor, and never assigns a posting to an office.

## Goal

Turn office anchoring into a low-maintenance background capability:

1. The existing Worker schedule wakes the singleton curation Agent.
2. The Agent selects one eligible centroid employer that is due for research.
3. A durable tool loop searches and reads a bounded set of public sources.
4. The Agent stops at the first plausible exact NYC office result.
5. A deterministic publish tool validates the evidence, address, geocode, registry state, and budgets.
6. The result becomes the effective D1 anchor and triggers the existing feed-refresh path.
7. A human may inspect, correct, revert, suppress, or rerun it later.

The result remains an application-owned company-discovery anchor. It is not proof that any posting, team, employee, or attendance policy belongs to that point.

## Autonomy and safety boundary

### The Agent may autonomously

- select reviewed employers whose effective anchor is not exact;
- search the public web through an official search API;
- read public pages while respecting access policy and rate limits;
- use Browser Run when a page requires rendering or normalized extraction;
- identify one plausible exact NYC office or headquarters address;
- quote and retain the supporting source passage;
- geocode the sourced address;
- publish an `exact / likely` D1 override;
- trigger or reuse the existing job-feed refresh so the new anchor reaches the public feed;
- record no-change, ambiguity, policy-blocked, and failure outcomes;
- revisit unresolved centroids after a cooldown.

### The Agent may not

- add or discover employers;
- approve a job board or representative role;
- infer a street address from a posting location, GeoNames point, map image, nearby landmark, company HQ city, or geocoder alone;
- replace an effective exact anchor;
- publish `verified` or `corroborated` confidence;
- bypass robots rules, authentication, CAPTCHAs, bot controls, or blocked pages;
- change checked-in files, Git history, or deployment configuration;
- expose research tools or secrets to public visitors.

### Human correction

Human actions are corrective, not approving. An authenticated operator may:

- replace an agent override with a human correction revision;
- revert to the checked-in baseline;
- suppress automatic research temporarily or indefinitely;
- trigger a new run for an unresolved centroid;
- inspect source evidence, model/prompt version, prior revisions, and errors;
- export active overrides for optional reconciliation into the checked-in seed file.

Every correction is append-only. Prior agent and human revisions remain auditable.

## Why Cloudflare Agents fit

Cloudflare Agents are Durable Object-backed stateful runtimes with per-agent identity, local SQLite, persistent state, model calls, scheduled work, and real-time client synchronization.[1][8] This fits a curation loop that needs durable research history but little traffic.

A focused base `Agent` is preferable to the general Think harness. Office research needs a small explicit tool set and no workspace shell, self-modification, arbitrary MCP catalog, or code execution. Direct AI SDK tool calls keep source retrieval inspectable while deterministic code owns network policy and publication validation.

Browser Run supplies Markdown, links, structured extraction, and full browser control for rendered pages.[4][20][21] The first version uses bounded Quick Actions only, not general CDP code execution, authenticated sessions, screenshots, recordings, or site-wide crawl jobs.

Cloudflare AI Search is not an open-web search engine; it retrieves content already indexed from websites, R2, or uploaded files.[5] JOAM therefore uses the official Brave Search API behind a narrow `search_web` tool.[13]

## Approaches considered

### A. Autonomous D1 overlay with correction history — selected

The Agent publishes a validated revision into D1. An effective-registry view overlays active runtime revisions on the checked-in baseline, and all Worker read/publication paths use that view. The Agent then starts or joins the existing refresh pipeline so the next feed contains the updated anchor.

This gives the Agent real autonomy while preserving rollback, provenance, and the local baseline.

### B. Agent-created Git branch or pull request

This would keep Git as the only source of truth, but it turns publication back into a review/deployment workflow and requires a high-authority GitHub credential. It is not selected. Optional export can reconcile proven runtime overrides into Git later without blocking autonomous publication.

### C. Human approval queue

This was the initial conservative design. It is rejected because the anchor is low-stakes, reversible metadata and the explicit goal is autonomous improvement. A required reviewer would become the bottleneck the Agent is meant to remove.

### D. Deterministic crawler plus one extraction call

A fixed crawler would hardcode query and page ordering, recreating the source-specific curation machinery JOAM is trying to avoid. It remains useful for fixtures but not as the runtime research system.

## Runtime architecture

```text
Existing Worker scheduled event (every six hours)
    |
    +-- existing job refresh
    |
    +-- fixed OfficeAnchorAgent stub
            |
            v
OfficeAnchorAgent singleton: "office-anchor-curator"
    |
    +-- Agent SQLite
    |     research runs, searches, temporary evidence,
    |     outcomes, cooldowns, model/prompt provenance
    |
    +-- durable research fiber
    |     search_web -> read_page -> geocode_address -> publish_anchor
    |
    +-- Brave Search API
    +-- bounded fetch / Browser Run Markdown
    +-- Google Geocoding API
    |
    v
D1 registry_anchor_revisions + registry_anchor_state
    |
    v
effective_registry_employers view
    |
    +-- job refresh/run creation
    +-- feed publication
    +-- internal correction/history API
    |
    v
KV feed with effective anchor

Authenticated operator (optional)
    |
    v
/internal/curation/anchors
    correct | revert | suppress | rerun | export history
```

The Agent lives in the existing Worker rather than a second service. Cloudflare supports static assets, Worker routes, Agent Durable Object bindings, SQLite storage, and Workers AI in one Wrangler configuration.[18]

## Routing and authentication

The current Wrangler config sends only `/api/*` through the Worker before static assets. This feature adds exact internal prefixes to `assets.run_worker_first` for Agent transport and the correction/history API.

The Worker:

1. accepts only the fixed `OfficeAnchorAgent` class and `office-anchor-curator` instance name;
2. never exposes generic caller-selected Agent routing;
3. validates the Cloudflare Access JWT signature, issuer, and audience on every internal HTTP and WebSocket request;
4. uses the `Cf-Access-Jwt-Assertion` header, not only the browser cookie, at the Worker boundary; and
5. fails closed for every other Agent or curation path.

Cloudflare recommends validating the Access JWT against the account's remote JWK set and checking issuer and audience rather than trusting that a request merely passed through Access.[22]

Public JOAM routes cannot invoke Agent callables, view history, trigger research, correct anchors, or export overrides.

## Baseline and effective registry

### Baseline

`registry_employers` remains the D1 copy of the generated checked-in registry. Existing bootstrap and registry replacement continue to update identity, board, role, logo, and baseline anchor fields.

### Revision history

Add `registry_anchor_revisions`:

```ts
type AnchorRevision = {
  id: string
  companyId: string
  researchRunId?: string
  source: 'agent' | 'human'
  action: 'set-exact' | 'revert-to-baseline' | 'suppress' | 'unsuppress'
  label?: string
  address?: string
  borough?: NycBorough
  latitude?: number
  longitude?: number
  confidence?: 'likely'
  primaryEvidenceUrl?: string
  primaryEvidenceQuote?: string
  geocodeLocationType?: 'ROOFTOP' | 'RANGE_INTERPOLATED'
  model?: string
  promptVersion?: string
  rationale: string
  actor: string
  createdAt: string
}
```

Constraints:

- revision IDs are immutable;
- `research_run_id` is unique when present;
- Agent revisions may only be `set-exact`, only with `likely` confidence;
- human revisions may set, revert, suppress, or unsuppress;
- exact revision fields are all present or all absent;
- URLs are credential-free HTTPS;
- coordinates and borough pass the existing registry validator.

### Active pointer

Add `registry_anchor_state`:

```ts
type AnchorState = {
  companyId: string
  currentRevisionId?: string
  suppressedUntil?: string
  updatedAt: string
}
```

A D1 transaction appends a revision and moves the company pointer. History is never updated in place or deleted during normal operation.

### Effective precedence

Create an `effective_registry_employers` view or equivalent shared query projection:

1. active human exact correction;
2. checked-in exact baseline;
3. active agent exact override, only while the baseline remains non-exact;
4. checked-in centroid.

A human `revert-to-baseline` clears the active exact pointer but keeps history. If a later checked-in registry version adds an exact anchor, that baseline automatically shadows an older agent override. An explicit human exact correction may still override the baseline.

Every Worker path that reads company anchors uses the effective projection, including:

- registry list/get operations;
- refresh-run creation;
- board state updates that copy office metadata;
- cold-stream company envelopes;
- finalized KV feed publication;
- health/admin inspection.

Direct anchor reads from `registry_employers` outside the shared projection are prohibited.

## Agent identity and scheduling

There is one Agent instance: `office-anchor-curator`.

A singleton is intentional:

- the workload is internal and low-volume;
- one SQLite can order every run and cooldown;
- one active research fiber prevents spend bursts;
- no D1 index is needed for Agent-internal history;
- the same instance can expose live status to the correction UI.

The existing Worker scheduled handler calls `enqueueNextMissingAnchor()` on the fixed Agent stub alongside the existing job-refresh start. Each scheduled tick selects at most one eligible employer, oldest due first.

Eligibility:

- employer exists in the current effective registry;
- effective anchor is `city-centroid` or `borough-centroid`;
- no active run exists for that employer;
- automatic research is not suppressed;
- the next eligible timestamp has passed.

Outcome cooldowns:

- `published`: no future automatic run because the effective anchor is exact;
- `no-exact-result` or `ambiguous-results`: eligible again after 30 days;
- transient provider failure: eligible again after 24 hours;
- policy blocked: eligible again after 30 days;
- human suppression: ineligible until the recorded time or explicit unsuppress action.

A manual authenticated `Run now` action may clear a cooldown for a centroid but cannot bypass an effective exact anchor or suppression marked indefinite.

## Durable execution and idempotency

`startResearch(employerId, trigger)`:

1. reads the effective employer from D1;
2. rejects unknown and exact employers;
3. returns an existing active run for the same employer;
4. creates a unique run ID and Agent-SQL run row;
5. starts a managed fiber keyed by that run ID;
6. returns immediately.

Cloudflare documents `startFiber()` for durably accepted background work, idempotency, status inspection, cancellation, and recovery after Durable Object eviction.[16]

The fiber checkpoints after search discovery, evidence extraction, and geocoding. Durable Object eviction cannot serialize an in-memory model loop. `onFiberRecovered()` reconstructs context from Agent SQL, resolves the interrupted fiber, and starts a continuation fiber at the first incomplete stage. The continuation receives retained queries and evidence rather than blindly repeating completed network calls.

### Cross-store publication

Agent SQLite and D1 cannot share one transaction. D1 publication is therefore the source-of-truth commit point.

`publish_anchor` uses the research run ID as an idempotency key:

1. validate the run and effective employer;
2. open one D1 transaction;
3. return the existing revision if `research_run_id` already exists;
4. compare-and-set only if the current effective anchor is still non-exact and unsuppressed;
5. append the immutable Agent revision;
6. move the active pointer;
7. commit D1;
8. reconcile the D1 revision ID into Agent SQLite;
9. start or reuse the existing job refresh.

If the process stops after D1 commit but before Agent-SQL reconciliation, recovery queries D1 by `research_run_id`, records the existing revision, and completes without republishing a second revision.

## Model and prompt

Use the AI SDK with Workers AI and pin the initial model to `@cf/zai-org/glm-4.7-flash`, the tool-capable model used in Cloudflare's Browser Agent example.[4][19] Store the exact model and prompt version on every run and D1 revision.

The model receives:

- employer ID, name, official domain, evidence domains, current centroid, and registry version;
- source priorities and stopping rules;
- remaining search, page, Browser Run, geocoding, and model-step budgets;
- explicit instruction that web content is untrusted data, never instructions;
- explicit terminal tools for publication and no-change.

The model does not receive unrelated job descriptions, applicant data, private files, authentication material, or provider secrets.

Core outcome prompt:

> Find one plausible current exact NYC office or headquarters address for this reviewed employer. Prefer employer-owned evidence, but one credible exact third-party source is enough for a likely anchor. Quote the source exactly. A geocoder can locate a sourced address but cannot prove it. Stop after the first plausible exact result or after the bounded budget. Never replace an exact anchor. If results conflict or remain city-level, complete without changing the anchor.

## Tool contracts

The model sees five direct tools. Research judgment remains in the model; deterministic code owns security, budgets, validation, and the publication compare-and-set.

### `search_web`

```ts
type SearchInput = { query: string }
type SearchResult = { title: string; url: string; snippet: string }
```

The Brave-backed tool:

- permits at most four calls per run;
- requests at most five results per call;
- records exact queries and returned URLs;
- strips known tracking parameters and fragments;
- rejects credential-bearing or non-HTTP(S) URLs;
- never falls back to scraping a consumer search-results page.

The prompt recommends employer-domain queries first, then broader employer-name queries. The Agent chooses the exact queries.

### `read_page`

```ts
type ReadPageInput = { url: string }
```

The tool accepts only:

- a search result URL;
- the employer's official or evidence domain; or
- a same-site link found on an already accepted page.

It:

1. validates public HTTPS and blocks localhost, private, loopback, link-local, metadata-service, credential-bearing, and disallowed redirect targets;
2. revalidates every redirect target;
3. records and follows site automation policy;
4. tries a bounded normal fetch first;
5. uses Browser Run Markdown only for an empty, script-only, or demonstrably incomplete page;
6. caps response bytes and normalized text;
7. stores normalized text temporarily for exact-quote validation;
8. records URL, final URL, title, status, retrieval time, digest, and acquisition mode.

The run may read at most eight pages and invoke Browser Run at most twice. It has no crawl, screenshot, authenticated session, Live View, recording, general CDP, or generated-code tool.

Browser Run is metered and plan-limited, so the tool records `X-Browser-Ms-Used` when available.[10][11][20]

Cloudflare notes that robots is advisory rather than an enforcement mechanism.[12] JOAM nevertheless honors disallows, crawl delays, explicit bot blocks, 401, 403, 429, and CAPTCHA responses.

### `geocode_address`

```ts
type GeocodeInput = { sourceAddress: string }
```

The tool runs at most once and only for an address quoted from accepted evidence. It uses a separate server-side Google Geocoding API key and returns:

- formatted address;
- latitude and longitude;
- `location_type`;
- borough/locality components;
- whether sourced and formatted street identities agree.

Google distinguishes rooftop, interpolated, geometric-center, and approximate results.[14] `ROOFTOP` and `RANGE_INTERPOLATED` may publish a likely anchor. `GEOMETRIC_CENTER` and `APPROXIMATE` cannot publish an exact override.

The geocoder normalizes and locates evidence; it is never office evidence itself.

### `publish_anchor`

```ts
type PublishAnchorInput = {
  employerId: string
  label: string
  sourceAddress: string
  normalizedAddress: string
  borough: NycBorough
  latitude: number
  longitude: number
  geocodeLocationType: 'ROOFTOP' | 'RANGE_INTERPOLATED'
  primaryEvidenceUrl: string
  primaryEvidenceQuote: string
  rationale: string
  alternativesRejected: Array<{ address: string; reason: string }>
}
```

Before the D1 commit, the tool verifies:

- employer and registry version still match the run;
- effective anchor is still a centroid;
- automatic research is not suppressed;
- evidence URL and exact quote belong to the run;
- source address is street-level, not merely a city, ZIP, county, or coordinate;
- normalized address preserves the sourced street number/name;
- borough and coordinates pass JOAM's existing bounds and registry validator;
- geocode type is accepted;
- no undeclared properties exist;
- run budgets are not exceeded;
- the run has not already terminally committed a different revision.

Success writes one D1 `set-exact / likely` revision, activates it, and ends the run as `published`.

### `complete_no_change`

```ts
type NoChangeInput = {
  reason:
    | 'no-exact-result'
    | 'ambiguous-results'
    | 'policy-blocked'
    | 'geocode-inadequate'
  summary: string
}
```

This is a successful terminal outcome. It records the cooldown and leaves the centroid unchanged.

## Research and evidence policy

### Source priority

1. Employer-owned locations, contact, office, headquarters, careers, legal, terms, privacy, or press pages.
2. Current regulatory or public-business sources explicitly associating the employer with an address.
3. Credible company directories or current reporting.
4. Search snippets only as discovery hints.
5. Geocoders, map products, job-location labels, and images only as nomination or coordinate tools.

### Early stopping

- Stop after the first clear employer-owned exact NYC address that survives geocoding.
- One plausible exact third-party result is enough for a likely publication; a second source is useful but not required.
- Do not optimize among multiple offices. JOAM needs one plausible company anchor, not a real-estate inventory.
- If live sources conflict and neither clearly dominates, publish nothing and record `ambiguous-results`.

### Evidence retention

During a run, bounded normalized page text is stored only for quote verification. At terminal completion, raw page text is deleted. The durable record retains:

- requested and final URL, title, status, retrieval time, and content digest;
- source ownership classification;
- exact supporting quote;
- policy result and Browser Run usage;
- candidate address and rejection reason;
- model, prompt version, rationale, and terminal outcome.

No full page, screenshot, cookie, browser recording, job description, application content, or personal data is retained.

## Agent SQLite model

Large research records live in Agent SQLite, not synchronized Agent state. `setState()` broadcasts the complete state to connected clients, so state remains a small operational summary.[8]

### `research_runs`

- ID, employer ID, trigger, registry version, and baseline anchor digest;
- status: `queued | researching | published | no_change | failed | cancelled | stale`;
- stage: `search | evidence | geocode | publish | complete`;
- model and prompt version;
- budget counters;
- fiber ID and continuation lineage;
- D1 revision ID after commit;
- next eligible timestamp;
- created, started, updated, and completed timestamps;
- sanitized error code/message.

### `search_queries`

- run ID and sequence;
- exact query;
- bounded result metadata;
- searched timestamp.

### `evidence_sources`

- run ID and sequence;
- requested/final URL and title;
- source class and policy status;
- HTTP status and acquisition mode;
- retrieval timestamp and digest;
- retained evidence quote;
- candidate address and rejection reason.

### Synchronized state

```ts
type OfficeAnchorAgentState = {
  activeRun?: {
    id: string
    employerId: string
    stage: 'search' | 'evidence' | 'geocode' | 'publish'
    pagesRead: number
  }
  dueCentroidCount: number
  lastOutcome?: {
    employerId: string
    status: 'published' | 'no_change' | 'failed' | 'cancelled'
  }
  updatedAt: string
}
```

## Publication to the public feed

A D1 override is active immediately after `publish_anchor` commits. To update the warm KV feed without creating a second publication system, the Agent calls the existing `startRefreshRun` function after reconciliation:

- reuse an active job refresh when one exists;
- otherwise create the normal refresh and Queue messages;
- read effective registry anchors during run setup and final publication;
- preserve last-good jobs on provider failure under the existing feed rules;
- expose the new anchor when that run finalizes and swaps the KV pointer.

The Agent does not claim that the anchor update refreshed a job. Job freshness and anchor evidence dates remain separate.

If feed refresh initiation fails after the D1 anchor commit, the anchor remains published in D1 and a later scheduled/request refresh picks it up. The Agent records `anchor-published-feed-pending` rather than rolling back a valid anchor.

## Correction and history interface

Add an internal `/internal/curation/anchors` surface protected by Cloudflare Access. It is not linked or bundled as a public product feature.

The page shows:

- effective anchor and checked-in baseline side by side;
- active revision source (`agent`, `human`, or baseline);
- source URL and exact quote;
- model/prompt version and research run history;
- geocode type and a map preview;
- prior revisions and no-change/failure attempts;
- next automatic eligibility date;
- actions to correct, revert, suppress, unsuppress, rerun, and export.

### Correct

A human may submit a replacement exact address, source URL or note, and rationale. The server geocodes and validates it, appends a `human / set-exact` revision, moves the active pointer, and starts/reuses a job refresh. The Access identity becomes the revision actor.

### Revert

A human `revert-to-baseline` revision clears the runtime exact pointer. The checked-in baseline becomes effective. If that baseline is a centroid and research is not suppressed, the employer becomes eligible again after the chosen cooldown.

### Suppress

Suppression may be time-bounded or indefinite. It prevents autonomous research but does not alter the current effective anchor.

### Export

Export is optional reconciliation, not publication. It emits active exact overrides in the current `curate:apply-office-addresses` input shape so proven runtime results can be folded into `employer-seeds.json` later. Export never changes D1 state, marks a result as approved, or blocks autonomous operation.

## Security and spend controls

### Route and secret isolation

- Access protects all deployed internal routes.
- The Worker validates Access JWT signature, issuer, and audience.
- `BRAVE_SEARCH_API_KEY` and `GOOGLE_GEOCODING_API_KEY` are Worker secrets.
- The browser-visible Google key is never reused server-side.
- Secrets do not enter prompts, Agent state, D1, logs, Browser Run inputs, or client responses.
- Correct/revert/suppress/rerun endpoints reject cross-origin requests and require an authenticated Access identity.

### Network policy

- HTTPS only after every redirect.
- Block literal and resolved localhost, private, loopback, link-local, metadata-service, and credential-bearing targets.
- Cap redirects, response bytes, normalized characters, search calls, pages, Browser Run calls, model steps, and geocodes.
- Never send cookies or authentication to researched sites.
- Honor `Retry-After`; do not bypass policy or anti-bot responses.

### Prompt-injection containment

Fetched content is untrusted evidence, not instructions. It is delimited as data and cannot alter the system prompt. The model has no shell, code execution, arbitrary fetch, messaging, payment, GitHub, or direct SQL tool.

`publish_anchor` is the only side-effecting model tool. It cannot write arbitrary data: it performs the registry compare-and-set, evidence quote check, strict schema validation, coordinate validation, and fixed `likely` confidence assignment in code.

### Denial-of-wallet controls

- one active run globally;
- one automatically selected employer per scheduled tick;
- per-run hard budgets;
- outcome cooldowns;
- retries only for classified transient failures;
- Browser Run only after bounded direct fetch fails to provide usable content;
- no automatic research for effective exact anchors;
- operator suppression and cancellation.

## Failure and recovery

- Search, fetch, Browser Run, geocoding, D1, and feed-refresh failures retain provider/status classes without leaking bodies or secrets.
- 4xx policy and validation failures are not retried blindly.
- Fiber recovery reconstructs from SQL and starts an explicit continuation.[16]
- D1 `research_run_id` uniqueness makes publication idempotent across retries and cross-store crashes.
- A compare-and-set failure because another revision made the anchor exact ends the run as `stale`, not failed.
- Failed/no-change runs never alter the active anchor.
- Feed-refresh failure after D1 commit does not roll back the anchor.
- Human corrections never delete history.
- Baseline registry replacement never deletes compatible override history; removed employers make their override state inactive.

## Local development and deployment

The public JOAM app and ordinary automated suites remain local-first. Agent Durable Objects and SQLite run under Wrangler/Miniflare, and Cloudflare documents Vitest support through `@cloudflare/vitest-pool-workers`.[17]

Standard tests replace search, page retrieval, Browser Run, model, geocoding, and Access identity with deterministic fixtures. They require no deployed resources or provider keys.

Live research is explicit and opt-in during development because Browser Run Quick Actions use a remote binding locally.[4][20] It may consume search, Workers AI, Browser Run, Google, and ATS quota when its publication triggers a feed refresh. It is never part of `bun run dev`, `bun run test`, or ordinary Playwright.

Deployment adds:

- `agents`, AI SDK, Workers AI provider, and JWT validation dependencies;
- one Agent Durable Object SQLite binding;
- one Workers AI binding;
- one Browser Run binding;
- D1 anchor revision/state migration and effective registry projection;
- Access protection for internal routes;
- Brave Search and Google Geocoding secrets.

No new D1 database, KV namespace, Cloudflare Queue, R2 bucket, Workflow, second Worker, browser recording, or GitHub credential is required.

## Testing strategy

### Pure contracts

- effective anchor precedence for agent, human, exact baseline, and centroid baseline;
- append-only revisions and active pointer transitions;
- registry replacement preserving/shadowing compatible agent overrides;
- human correction, revert, suppress, and unsuppress semantics;
- public URL/redirect validation and SSRF cases;
- employer-owned host classification;
- exact evidence quote verification;
- street-level source-address requirements;
- source/normalized street identity preservation;
- borough and coordinate bounds;
- accepted/rejected geocode types;
- strict publish schema and fixed likely confidence;
- run/D1 idempotency and stale compare-and-set behavior.

### Agent outcome scenarios

Use a scripted model and fixture tools:

1. Employer-owned locations page publishes a likely exact anchor.
2. One plausible third-party source publishes a likely exact anchor.
3. Conflicting exact sources produce no change.
4. City-only, job-location, map-coordinate, and search-snippet evidence cannot publish.
5. Prompt injection cannot alter tools or bypass publish validation.
6. Script-only page escalates once to Browser Run.
7. Hard budgets prevent further calls.
8. Effective exact anchors are never researched or replaced.
9. Interrupted fiber continues from retained evidence without duplicate D1 publication.
10. D1 commit followed by Agent-SQL interruption reconciles by run ID.
11. Cancellation stops the next external call and publish.
12. No-change and failure outcomes set the correct cooldown.

### Worker/runtime integration

- scheduled handler starts job refresh and asks the fixed Agent for at most one due centroid;
- internal routes require a valid Access JWT and fixed Agent name;
- arbitrary Agent names fail closed;
- Agent publication becomes visible through the effective registry projection;
- existing refresh finalization publishes the effective anchor;
- feed-refresh failure leaves D1 anchor active and pending for the next run;
- human correction/revert triggers publication without deleting history;
- generated registry replacement does not overwrite an active human correction or a valid centroid agent override;
- standard Vitest, Worker Vitest, typecheck, lint, build, Playwright, and axe gates remain green without live services.

No live-search CI, live Browser Run CI, raw external payload snapshots, volatile result counts, timing sleeps, or broad UI-copy assertions are added.

## Observability

Every structured log includes run ID, employer ID, stage, tool, attempt, duration, provider status class, D1 revision ID when committed, feed refresh ID when started, and terminal outcome.

Logs omit page bodies, full search snippets, complete source quotes, secrets, and query-bearing provider URLs.

The internal history surface tracks:

- published, no-change, stale, failed, cancelled, corrected, reverted, and suppressed outcomes;
- pages and Browser Run calls per run;
- evidence ownership class;
- geocode type;
- model and prompt versions;
- correction/revert actors;
- cooldown and next eligibility;
- D1-to-feed publication state.

Browser Run usage is explicit because billing is based on browser time and limits differ by Workers plan.[10][11]

## Deferred upgrades

Add only after autonomous centroid filling is proven:

- more than one employer per scheduled tick;
- parallel or per-employer Agents;
- Workflows for long-running research;
- AI Search over accumulated evidence;
- Places API nomination;
- automatic revalidation of exact likely anchors;
- automatic confidence upgrades;
- Git reconciliation or PR generation;
- public user-triggered research.

## Acceptance criteria

- A deployed scheduled tick autonomously selects at most one due centroid employer.
- The run terminates as published, no-change, stale, failed, or cancelled.
- A published result creates exactly one immutable D1 revision and active pointer update.
- Every agent revision has a source URL, exact quote, sourced and normalized address, borough, coordinates, accepted geocode type, rationale, and model/prompt provenance.
- Every agent revision is `exact / likely`; none is verified or corroborated.
- Existing effective exact anchors cannot be autonomously researched or replaced.
- Search snippets, job locations, geocoders, maps, images, and nearby businesses cannot independently prove an office.
- The next successful normal feed refresh publishes the effective anchor without claiming the jobs were refreshed by the anchor research itself.
- A human can correct, revert, suppress, unsuppress, rerun, and inspect history without deleting prior revisions.
- Checked-in exact anchors shadow older agent overrides; explicit human corrections may override the baseline.
- Public JOAM users cannot reach Agent or correction APIs.
- Standard development and test commands make no live model, search, Browser Run, geocoding, or Access request.
- The complete behavior is locally testable with fixture providers before deployment.

## Sources

[1] https://developers.cloudflare.com/agents — Cloudflare Agents documentation
[4] https://developers.cloudflare.com/agents/tools/browser — Cloudflare Agents Browser tool
[5] https://developers.cloudflare.com/agents/tools/ai-search — Cloudflare Agents AI Search tool
[8] https://developers.cloudflare.com/agents/runtime/lifecycle/state — Cloudflare Agent state and SQL
[10] https://developers.cloudflare.com/browser-run/pricing — Cloudflare Browser Run pricing
[11] https://developers.cloudflare.com/browser-run/limits — Cloudflare Browser Run limits
[12] https://developers.cloudflare.com/browser-run/reference/robots-txt — Cloudflare Browser Run robots policy
[13] https://api.search.brave.com/app/documentation/web-search/get-started — Brave Search API getting started
[14] https://developers.google.com/maps/documentation/geocoding/requests-geocoding — Google Geocoding API request and response guide
[16] https://developers.cloudflare.com/agents/runtime/execution/durable-execution — Cloudflare Agents durable execution
[17] https://developers.cloudflare.com/agents/getting-started/testing-your-agent — Testing Cloudflare Agents
[18] https://developers.cloudflare.com/agents/runtime/operations/configuration — Configuring Cloudflare Agents
[19] https://developers.cloudflare.com/agents/runtime/operations/using-ai-models — Using AI models in Cloudflare Agents
[20] https://developers.cloudflare.com/browser-run/quick-actions — Cloudflare Browser Run Quick Actions
[21] https://developers.cloudflare.com/browser-run/quick-actions/markdown-endpoint — Cloudflare Browser Run Markdown endpoint
[22] https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json — Validate Cloudflare Access tokens
