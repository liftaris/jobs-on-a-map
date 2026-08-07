# Job and office data provenance

Job on a Map serves a normalized same-origin NDJSON feed from a local-first Cloudflare Worker. The Worker refreshes only evidence-complete employers from documented anonymous Greenhouse, Ashby, and Lever boards. D1 stores normalized refresh/last-good state, Queues isolate one board operation per message, and KV stores the current deterministic feed. The browser never contacts provider hosts and does not persist job-board data in Cache Storage.

The canonical provider posting remains authoritative for availability and full details. JOAM never persists provider descriptions, application forms, raw payloads, unsupported salary data, benefits, experience requirements, hybrid-policy claims, or commute claims.

## Approved production registry

The production trust boundary is `src/data/approved-employer-registry.ts`. Each entry has a reviewed board identity, current eligible NYC role evidence, exact employer-owned office evidence, curated coordinates, and a local employer-owned logo asset with pinned SHA-256, media type, and dimensions.

| Company | Provider | Reviewed board identifier | Employer-owned office evidence |
|---|---|---|---|
| Point72 | Greenhouse | `point72` | [Locations](https://point72.com/locations/) |
| Mammoth Brands | Greenhouse | `mammothbrands` | [Terms](https://www.mammothbrands.com/termsofuse), [Harry's Inc. rebrand announcement](https://www.mammothbrands.com/news/press-release-harry-s-inc-rebrands-as-mammoth-brands-to-reflect-growing-portfolio-of-brands) |
| Datadog | Greenhouse | `datadog` | [Contact and global headquarters](https://www.datadoghq.com/about/contact/) |
| MongoDB | Greenhouse | `mongodb` | [Office locations](https://www.mongodb.com/company/office-locations) |
| Ramp | Ashby | `ramp` | [Careers and corporate footer](https://ramp.com/careers) |
| Spotify | Lever | `spotify` | [New York office](https://www.lifeatspotify.com/find-your-team/locations/new-york) |

The prior 20-company browser registry remains only as deterministic test-fixture input. It is not a Worker ingestion trust boundary.

Candidates with valid address evidence but no current supported board remain pending. The current review leaves The New York Times Company, Braze, and SoundCloud pending because their formerly observed board identifiers no longer resolve through a supported anonymous endpoint.

## Provider contracts

| Provider | Endpoint | Authentication | Canonical URL and retained fields |
|---|---|---|---|
| Greenhouse | `https://boards-api.greenhouse.io/v1/boards/{boardToken}/jobs` | None for public GET board data | `absolute_url`; source location and optional valid `first_published` |
| Ashby | `https://api.ashbyhq.com/posting-api/job-board/{boardName}` | None for the public posting endpoint | `jobUrl`; primary/secondary locations and valid listed workplace/team/department/publication fields. The Worker sends an honest `JobOnAMap/0.1` user agent because anonymous generic requests currently receive `403`. |
| Lever | `https://api.lever.co/v0/postings/{site}?mode=json` | None for public postings | `hostedUrl`; primary/all locations and valid workplace/team/department fields. Lever Queue work is paced by at least one second. |

Every board response passes a strict provider adapter before D1 mutation. A complete successful fetch may deactivate missing prior jobs. A provider, deadline, or validation failure preserves the prior last-good jobs and source identity.

## NYC location and technical-role eligibility

Location and role rules are versioned. A provider job is retained in D1 when a primary or secondary provider label conservatively establishes one of New York City's five boroughs:

- Manhattan
- Brooklyn
- Queens
- the Bronx
- Staten Island

Generic remote-US, New York State, metro-area, Long Island, New Jersey, and ambiguous labels are excluded unless an exact provider-label override has been reviewed and checked in. Job location labels do not prove an employer office.

D1 retains both role-eligible and role-ineligible NYC jobs from a complete board fetch so classification remains auditable. Only eligible technical families enter the published feed. Families include engineering, data/AI, infrastructure/SRE/DevOps, security, IT/QA, product, product/UX design, solutions architecture/engineering, and technical support. Ambiguous business, brand, marketing, sales, operations, and people roles remain excluded unless reviewed by exact provider-job override.

## Refresh, publication, and browser behavior

- Scheduled and request refreshes create or reuse one active D1 run.
- One plain `{ runId, companyId }` Queue message owns each approved board.
- Complete board work has a 15-second deadline and a token-fenced lease so stale consumers cannot overwrite a reclaimed attempt.
- Successful and failed terminal transitions are idempotent and counted once.
- The final consumer atomically builds a validated deterministic NDJSON feed, writes KV, then commits the D1 publication pointer.
- Warm browser requests stream the KV object without buffering.
- A true cold request emits append-only company/error records from D1 and returns a stable continuation cursor when bounded polling expires.
- The browser validates every NDJSON record and preserves immutable accumulated companies/jobs across continuation requests.

The feed is `no-store` in the browser. KV/D1 provide shared last-good state; per-visitor browser caches are not used.

## Office addresses and coordinates

Office evidence is separate from job eligibility. Every published employer requires an exact address on an employer-owned office, headquarters, careers, contact, legal, or corporate page. Coordinates are curated map anchors produced after address review. They are not evidence that every posting, team, or employee is assigned to that building.

Public datasets and directories are nomination/corroboration sources only:

| Source | Address semantics | Use |
|---|---|---|
| [NYC SBS Certified Business List `ci93-uc8s`](https://data.cityofnewyork.us/d/ci93-uc8s) | Certified business and mailing address, website, coordinates, BIN/BBL | High-value NYC candidate/domain join |
| [NYC DCWP Issued Licenses `w7w3-xahh`](https://data.cityofnewyork.us/d/w7w3-xahh) | Licensed premises | Covered-category nomination |
| [NYS Active Corporations `n9v6-gdp6`](https://data.ny.gov/d/n9v6-gdp6) and [address history `2tms-hftb`](https://data.ny.gov/d/2tms-hftb) | Registration/process/agent/CEO/principal-office address by record type | Legal-name and DOS-ID corroboration |
| [GLEIF LEI](https://api.gleif.org/api/v1/lei-records) | Legal and headquarters address | Strong nomination when current; records can be stale or wrong |
| [SEC EDGAR Submissions](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) | Filer business/mailing metadata; filing cover pages may label principal executive office | Regulatory corroboration |
| [DOL OFLC disclosures](https://www.dol.gov/agencies/eta/foreign-labor/performance) | Employer/application and worker-worksite locations | NYC-employment nomination, never office proof |
| [Built In NYC](https://www.builtinnyc.com/companies) | Company/city profiles and official-domain links; exact streets are inconsistent | Manual nomination/domain discovery only |

Built In is not scraped or redistributed. Its current terms restrict crawling/scraping and substantial copying. A reviewer may use a public profile to identify an official employer domain. Automated evidence discovery then reads permitted employer-domain robots/sitemaps and a bounded set of contact, locations, offices, careers, privacy, terms, legal, or imprint pages. JSON-LD `Organization`/`PostalAddress` and visible footer addresses are candidates for human review.

Checkbook NYC exposes vendor/payee identities but not a general vendor-address field. WARN addresses are impacted work sites. PLUTO, DOB, and DOF describe parcels, buildings, permits, or owners rather than a complete tenant directory.

## Reproducible curation

`data/curation/manifest.json` pins:

- Common Crawl collection `CC-MAIN-2026-30`, bounded per-provider Greenhouse/Ashby queries, and output digests for 2,196 tenant candidates; Lever enters only through exact employer-owned careers links;
- FY2025 Q1-Q4 DOL LCA disclosure/worksite pairs, byte sizes, SHA-256 digests, `CASE_NUMBER` join, and output digest for 4,296 employer candidates across 14,978 eligible cases;
- rule/parser versions;
- address nomination sources and limitations;
- the digest of `data/curation/candidates.json`.

`scripts/curation/README.md` documents offline/live review and bounded Common Crawl/DOL commands. Candidate discovery never promotes directly into the registry. `scripts/curation/review-candidates.ts --live` rechecks exact board identity, representative current role, employer-owned address text, and local logo assets.

## Testing and map-media boundary

Standard Vitest and Playwright use `VITE_JOB_DATA_TEST_MODE=1` with a compact deterministic fixture. They make no provider requests. Worker tests use local Miniflare D1, KV, and Queue bindings with the real migration. `bun run test:local-worker` additionally exercises an isolated strict-port Vite/Worker runtime, controlled Queue refresh, progressive browser rendering, and warm KV feed while blocking browser egress.

Google Maps, Street View, and Aerial View load at runtime. Google imagery, Aerial View media, and short-lived signed media URLs are not persisted as evidence, thumbnails, or application data.

## First-party references

- [Greenhouse Job Board API](https://developers.greenhouse.io/job-board.html)
- [Ashby public job posting API](https://developers.ashbyhq.com/docs/public-job-posting-api)
- [Lever Postings API](https://hire.lever.co/developer/documentation)
- [Cloudflare D1](https://developers.cloudflare.com/d1/)
- [Cloudflare Queues](https://developers.cloudflare.com/queues/)
- [Cloudflare KV](https://developers.cloudflare.com/kv/)
