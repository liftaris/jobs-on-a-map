# Direct job-board data design

**Status:** Superseded on 2026-08-07 by `2026-08-06-expanded-employer-worker-feed-design.md`
**Date:** 2026-08-06
**Supersedes:** The static job-data acquisition and loading decisions in `2026-08-02-job-on-a-map-design.md`

## Goal

Replace JOAM's checked-in production job snapshot with current listings loaded from documented anonymous job-board APIs. Keep JOAM's curated company identities and NYC office anchors static because a posting's location is not proof of a specific office assignment.

The local PoC must run without a paid job-data provider, backend, database, API key, or scheduled collector. The browser will load Greenhouse, Ashby, and Lever boards through provider adapters and retain normalized board snapshots in a six-hour stale-while-revalidate cache.

## Evidence and decision

A live probe on 2026-08-06 confirmed that all 20 selected JOAM companies still expose documented anonymous Greenhouse Job Board API feeds. Those feeds returned 296 listings whose source location contained `New York`, `NYC`, or `Manhattan`, compared with 298 records in the 2026-08-02 snapshot. Every board returned HTTP 200 and a provider-supplied canonical posting URL.

Representative live requests also observed cross-origin browser access on all three selected provider hosts:

- Greenhouse `boards-api.greenhouse.io`: `Access-Control-Allow-Origin: *`
- Ashby `api.ashbyhq.com`: `Access-Control-Allow-Origin: *`
- Lever `api.lever.co`: `Access-Control-Allow-Origin: *`

Greenhouse, Ashby, and Lever each document anonymous public job-posting feeds. Lever's API host advertises `Crawl-delay: 1`. Greenhouse's API-host robots file disallows only `/embed/`. Ashby's documented endpoint is explicitly intended to populate public careers pages; its API-host `robots.txt` returned 401 during the probe, so the implementation must stay on the documented endpoint and avoid additional discovery or crawling.

The current production registry remains Greenhouse-only because those feeds cover every selected company. Ashby and Lever adapters ship now so a future reviewed company registry entry does not require changing the data-loading architecture.

## Scope

### Included

- A checked-in company and board registry containing the existing 20 company identities, logos, curated office anchors, provider, and board identifier.
- Greenhouse, Ashby, and Lever response adapters behind one provider-neutral contract.
- Direct browser requests to documented anonymous board APIs.
- Conservative NYC eligibility filtering from provider-supplied location labels.
- Application-owned Cache Storage entries per board.
- Six-hour stale-while-revalidate behavior.
- Loading, partial-data, stale-data, and total-failure states.
- Canonical provider links and truthful per-board retrieval timestamps.
- Removal of the checked-in production jobs snapshot and static-snapshot UI language.
- A small deterministic test fixture that is not used by production.

### Excluded

- TheirStack or any other paid aggregation API.
- API keys or `VITE_` job-data credentials.
- A backend, database, scheduled collector, service worker, or Cloudflare Worker.
- Company discovery, board-slug discovery, or broad crawling.
- Workday, Gem, SmartRecruiters, Recruitee, Rippling, or HTML/sitemap adapters.
- Full descriptions, applications, recruiter details, EEO fields, or applicant data.
- Office-address discovery or automatic job-to-office verification.
- Salary, experience, benefit, attendance, commute, or freshness inference.
- Provider live tests in the automated suite.

## Architecture

### Static company and board registry

Separate application-owned map data from provider-owned job data. Each company retains its existing stable JOAM ID, domain, logo path, and curated office anchor. A discriminated board configuration names the provider and its reviewed public identifier.

```ts
type BoardConfig =
  | { provider: 'greenhouse'; boardToken: string }
  | { provider: 'ashby'; boardName: string }
  | { provider: 'lever'; site: string }

type CompanyRegistryEntry = Company & {
  board: BoardConfig
}
```

Board identifiers are curated configuration, not discovered at runtime. The registry is the only place that associates a provider board with a JOAM company and its map anchor.

### Provider adapters

Each adapter implements the same boundary:

```ts
type BoardSnapshot = {
  cacheKey: string
  companyId: string
  provider: JobSource
  fetchedAt: string
  jobs: Job[]
}

type BoardAdapter = {
  fetchBoard(config: BoardConfig, company: Company, signal: AbortSignal): Promise<BoardSnapshot>
}
```

Adapters own endpoint construction, response validation, provider field mapping, canonical-link selection, and source-location extraction. They return only JOAM's normalized fields. Raw responses and full descriptions do not cross the adapter boundary or enter persistent cache.

Provider mappings:

| Provider | Stable identity | Canonical link | Location | Publication time | Optional metadata |
|---|---|---|---|---|---|
| Greenhouse | board token + returned `id` | `absolute_url` | `location.name` | `first_published` | Workplace type remains `unknown`; no detail-page fetches |
| Ashby | board name + returned `id` | `jobUrl` | primary and secondary location labels | `publishedAt` | Map documented workplace type, team, and department only when values validate |
| Lever | site + returned `id` | `hostedUrl` | documented category location | provider timestamp only when its semantics match publication | Map documented workplace type, team, and department only when values validate |

`sourceUrl` must be an HTTPS URL returned by the provider. The implementation must not synthesize or rewrite canonical job URLs. `capturedAt` is the board retrieval date. Unknown or unsupported fields remain absent or `unknown`.

### NYC eligibility

A normalized job is eligible only when at least one provider-supplied primary or secondary location label contains `New York`, `NYC`, or `Manhattan`, case-insensitively. This intentionally preserves the existing PoC boundary.

- Do not treat a generic US-remote role as NYC.
- A remote or hybrid role with an explicit NYC source location remains eligible; the workplace flag does not prove office attendance.
- Do not silently expand the filter to Brooklyn, Queens, the Bronx, Staten Island, New Jersey, or the broader metro area.
- Attach an eligible job to the selected company's curated office anchor while continuing to label that coordinate as an anchor, not a verified assignment.

### Browser data source and cache

Use the browser Cache Storage API directly; do not register a service worker. The cache stores one normalized JSON envelope per board under a synthetic same-origin request key:

```text
/__joam-cache__/job-boards/v1/{provider}/{encoded-board-id}
```

Each envelope contains a schema version, company ID, provider, board identifier, `fetchedAt`, and normalized jobs. Versioned keys make invalidation explicit when the normalized schema changes.

On application start:

1. Read configured board entries from Cache Storage.
2. Validate every cached envelope before use. Delete malformed or wrong-version entries.
3. If an entry is younger than six hours, use it and make no request.
4. If every configured board has a valid cache entry, render the aggregate immediately; revalidate stale entries in the background.
5. If any board has no valid cache entry, keep the initial loading state while all stale-revalidation and missing-board fetch queues settle. Cached snapshots still contribute to the aggregate produced afterward.
6. Emit the aggregate ready or partial state after those initial queues settle, or total error when no board can contribute data.
7. Replace only the successfully refreshed board entry and recompute the aggregate dataset.
8. Keep deterministic company order from the registry and deterministic title order within each company.

Requests are serialized per provider host. Lever requests observe at least one second between calls. Abort outstanding requests when the data source is disposed.

The six-hour TTL is evaluated only when a load starts on application mount or retry. An open page does not schedule an in-page timer to revalidate automatically when cached data crosses the TTL.

Cache Storage is preferred over `localStorage` because Ashby board responses can be large, and over IndexedDB because the PoC does not need queries, migrations, or transactions. Storing normalized snapshots avoids persisting Ashby descriptions and reduces cache size.

### Application state

The job-data boundary exposes a discriminated state rather than a module-level dataset:

```ts
type JobDataState =
  | { status: 'loading' }
  | { status: 'ready'; dataset: Dataset; staleBoardIds: string[]; errors: BoardError[] }
  | { status: 'error'; errors: BoardError[] }
```

The search repository remains pure and synchronous once given a `Dataset`. `useJobSearch` receives the current dataset instead of importing a singleton. Existing map, result, selection, and URL-state components continue to consume normalized `Company`, `Job`, and `CompanyWithJobs` values.

The aggregate freshness shown by the product is conservative: use the oldest `fetchedAt` among board snapshots currently contributing jobs. A stale or failed refresh must not be described as current. Replace “Static snapshot” language with provider-neutral source/update status.

## Loading and failure behavior

- **Cold start:** Keep the application shell visible, show an explicit job-data loading state, and render the workspace after all never-cached board requests settle.
- **Warm fresh start:** Render cached data without network activity.
- **Warm stale start with complete cache coverage:** Render cached data immediately, mark stale boards while revalidation runs, then update successful boards in place.
- **Warm mixed start with any uncached board:** Keep the initial loading state until every initial stale-revalidation and missing-board fetch queue settles, then emit the aggregate ready or partial state.
- **Board refresh failure with cache:** Keep that board's cached jobs and report the board as stale.
- **Board failure without cache:** Omit that board's jobs, retain successful boards, and surface a partial-data warning.
- **All boards unavailable without cache:** Render a dedicated job-data error state with the original actionable errors and a retry action.
- **Invalid provider response:** Reject that board snapshot instead of partially trusting malformed records.

One provider failure must not erase successful or cached results from other boards. A failed refresh never overwrites a valid cache entry.

## Cloudflare deployment boundary

The local PoC and a low-traffic Cloudflare Pages deployment can use the same direct-browser implementation. Cache Storage is per browser, so a public deployment causes each new visitor to contact provider APIs independently.

Before meaningful public traffic, replace the browser source with a same-origin Cloudflare Worker or Pages Function that runs the same provider-normalization contract and uses Cloudflare's shared cache. The frontend should depend on the `JobDataState`/dataset boundary, not provider URLs, so that transition does not require changing search, map, or job components. The Worker, deployment configuration, and shared cache are explicitly deferred from this local PoC.

If a static Cloudflare deployment adds a Content Security Policy, `connect-src` must allow the three documented API hosts until a same-origin Worker replaces them.

## Testing strategy

Testing is deliberately narrow and contract-driven.

1. A parameterized adapter suite uses one minimal inert fixture per provider to prove stable ID, company association, conservative NYC filtering, canonical URL choice, and omission of unsupported metadata.
2. Focused cache tests prove:
   - a fresh entry returns data without fetching;
   - stale entries return immediately when every configured board has cache and are replaced only after successful revalidation;
   - a failed revalidation retains stale data, while an uncached failure produces partial/error state.
3. Existing repository and component tests receive a small deterministic dataset through the new boundary.

Do not add provider live tests, fixed production job-count assertions, snapshots of external payloads, UI-copy assertions, cache timing sleeps, or tests whose only purpose is to preserve removed static-snapshot behavior.

## Documentation changes

Implementation must update:

- `README.md` to describe anonymous direct-board loading, browser caching, no job-data key, and Cloudflare's future shared-cache threshold.
- `docs/data-sources.md` to describe the registry, adapter evidence, retrieval/filtering rules, and per-browser freshness limitations.
- The original product design's static-data statements, either by linking to this superseding design or by marking the affected sections superseded.
- `.env.example` only if it contains TheirStack configuration from abandoned work; no direct-board credential belongs there.

## Acceptance criteria

- A fresh local checkout starts JOAM without a job-data API key or checked-in production jobs snapshot.
- The current 20-company registry loads from documented Greenhouse boards and produces eligible NYC jobs with canonical provider URLs.
- Greenhouse, Ashby, and Lever adapters share one normalized contract.
- On each application load or retry, board cache entries younger than six hours trigger no provider request; no in-page TTL timer runs afterward.
- Stale cache entries render immediately only when every configured board has cache; if any board is uncached, the initial aggregate waits for all stale-revalidation and missing-board queues to settle. Failed revalidation does not discard cached data.
- A never-cached provider failure yields truthful partial or total-error UI rather than fabricated fallback jobs.
- Cached data contains no full descriptions or unneeded provider payload fields.
- The UI no longer claims it is showing a static snapshot.
- Existing map/search/detail behavior continues to operate against dynamically supplied datasets.
- Automated coverage remains fixture-based, focused on adapter and cache contracts, with no fixed live counts or brittle provider/UI assertions.

## Primary sources

- Greenhouse Job Board API: <https://developers.greenhouse.io/job-board.html>
- Greenhouse API-host robots policy: <https://boards-api.greenhouse.io/robots.txt>
- Ashby Job Postings API: <https://developers.ashbyhq.com/docs/public-job-posting-api>
- Lever Postings API: <https://hire.lever.co/developer/documentation>
- Lever API-host robots policy: <https://api.lever.co/robots.txt>
