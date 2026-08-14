# Job and Office Data Provenance

Job on a Map serves a normalized same-origin NDJSON feed from a local-first Cloudflare Worker. The Worker refreshes only active companies with one active reviewed Greenhouse, Ashby, or Lever source. D1 stores normalized refresh and last-good state, Queues isolate one board operation per message, and KV stores the current deterministic feed. The browser never contacts provider hosts and does not persist job-board data in Cache Storage.

The canonical provider posting remains authoritative for availability and full details. JOAM never persists provider descriptions, application forms, raw payloads, unsupported salary data, benefits, experience requirements, hybrid-policy claims, or commute claims.

## Authoritative Company Model

`data/companies.json` is the checked-in seed for the current direct-ATS phase. It contains 37 companies:

- 37 active company records.
- 37 active sources, one per company.
- 29 optional exact anchors.
- 8 unanchored companies.

Bootstrap writes the seed into normalized D1 tables:

- `companies`: stable company identity, display name, domain, logo, status, seed order, and revision.
- `company_source_aliases`: observed provider identity aliases.
- `company_sources`: active direct ATS source configuration and source revision.
- `company_anchors`: optional exact office anchors only.

Runtime-only companies are preserved by bootstrap. Seed records are idempotently upserted, active seed sources stay active, and seed anchors are inserted or updated only when an exact anchor exists. A temporary unique index permits at most one active `company_sources` row per company; dynamic multi-source fan-out is deferred.

## Provider Contracts

| Provider | Endpoint | Authentication | Canonical URL and retained fields |
|---|---|---|---|
| Greenhouse | `https://boards-api.greenhouse.io/v1/boards/{boardToken}/jobs` | None for public GET board data | `absolute_url`; source location and optional valid `first_published` |
| Ashby | `https://api.ashbyhq.com/posting-api/job-board/{boardName}` | None for the public posting endpoint | `jobUrl`; primary/secondary locations and valid listed workplace/team/department/publication fields. The Worker sends an honest `JobOnAMap/0.1` user agent because anonymous generic requests currently receive `403`. |
| Lever | `https://api.lever.co/v0/postings/{site}?mode=json` | None for public postings | `hostedUrl`; primary/all locations and valid workplace/team/department fields. Lever Queue work is paced by at least one second. |

Every board response passes a strict provider adapter before D1 mutation. A complete successful fetch may deactivate missing prior jobs. A provider, deadline, or validation failure preserves the prior last-good jobs and source identity.

## Refresh Fencing

Each refresh run is fenced by the `board_runs` rows reserved for that run:

- company ID and stable sequence;
- company revision;
- source revision;
- provider and board identifier.

Run transitions and publication compare those reserved rows to the current active company/source set. A run is current only when the reserved row count equals the current active source count, every reserved company/source still exists and is active, revisions match, and provider/board identity matches. Changed, new, or removed active sources make the run stale and block dispatch, settlement, finalization, or publication.

## NYC Location and Technical-Role Eligibility

Location and role rules are versioned. A provider job is retained in D1 when a primary or secondary provider label conservatively establishes one of New York City's five boroughs:

- Manhattan
- Brooklyn
- Queens
- the Bronx
- Staten Island

Generic remote-US, New York State, metro-area, Long Island, New Jersey, and ambiguous labels are excluded unless an exact provider-label override has been reviewed and checked in. Job location labels do not prove an employer office.

D1 retains both role-eligible and role-ineligible NYC jobs from a complete board fetch so classification remains auditable. Only eligible technical families enter the published feed. Families include engineering, data/AI, infrastructure/SRE/DevOps, security, IT/QA, product, product/UX design, solutions architecture/engineering, and technical support.

## Office Addresses And Map Placement

Office-address evidence is separate from job eligibility. A company office record always has one sourced address, a confidence level from 1 through 3, and a review date. Level 1 has one fetched publisher source. Level 2 has two independent publisher domains. Level 3 has fetched employer-owned evidence. A lower model claim lowers the final level.

Map placement is optional. Borough and coordinates form an all-or-none group derived from the free U.S. Census Geocoder. A company with an address but no placement publishes the address and remains in the unmapped rail. A company receives a map marker only when placement exists. A Census miss or provider failure never removes or blocks a supported address.

The confidence icon appears only beside the address in the company header. Level 1 shows one red bar. Level 2 shows orange and yellow bars. Level 3 shows three green bars.

A coordinate is not evidence that a posting, team, or employee is assigned to that office. JOAM does not infer salary, hybrid policy, attendance, commute, or other unsupported job facts from the office record.

## Runtime Google Media

Google Maps, Street View, Aerial View, and Google Places photos with their author attribution load only at runtime. They are available for exact anchors only. For an exact office anchor, the contextual photo lookup first searches by company name plus the curated address. When that yields no usable photo-bearing candidate, it performs an address-only Places Text Search and accepts the first photo-bearing Place within a bounded distance.

Because the fallback can resolve to another nearby Place, its imagery is contextual and does not prove the building, employer-controlled space, or any posting assignment. No media URI, author-attribution payload, photo, Aerial View media, short-lived signed URL, or transient Google detail is persisted as evidence, a thumbnail, or application data.

## Testing Boundary

Standard Vitest and Playwright use `VITE_JOB_DATA_TEST_MODE=1` with a compact deterministic fixture. Worker tests use local Miniflare D1, KV, and Queue bindings with all checked-in migrations. `bun run test:local-worker` exercises an isolated strict-port Vite/Worker runtime, controlled Queue refreshes, progressive browser rendering, and a warm KV feed while blocking browser egress.

## First-Party References

- [Greenhouse Job Board API](https://developers.greenhouse.io/job-board.html)
- [Ashby public job posting API](https://developers.ashbyhq.com/docs/public-job-posting-api)
- [Lever Postings API](https://hire.lever.co/developer/documentation)
- [Cloudflare D1](https://developers.cloudflare.com/d1/)
- [Cloudflare Queues](https://developers.cloudflare.com/queues/)
- [Cloudflare KV](https://developers.cloudflare.com/kv/)
