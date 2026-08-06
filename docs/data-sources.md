# Direct job-board data provenance

Job on a Map loads production listings directly from documented anonymous public job-board APIs. A curated company registry supplies stable company identities, reviewed board identifiers, logos, and application-owned NYC office anchors. Provider adapters validate and normalize listings in the browser. No job-data key, backend, database, board discovery, or company discovery is involved.

The current runtime registry uses Greenhouse for all 20 companies. Ashby and Lever adapters implement the same reviewed configuration boundary and are ready for future registry entries, but neither provider is active in the current registry.

## Curated production registry

Board identifiers are retained in `src/data/company-registry.ts` and are never discovered at runtime.

| Company | Provider | Reviewed board identifier |
|---|---|---|
| Squarespace | Greenhouse | `squarespace` |
| Cockroach Labs | Greenhouse | `cockroachlabs` |
| Yext | Greenhouse | `yext` |
| VTS | Greenhouse | `vts` |
| SeatGeek | Greenhouse | `seatgeek` |
| TripleLift | Greenhouse | `triplelift` |
| DoubleVerify | Greenhouse | `doubleverify` |
| Maven Clinic | Greenhouse | `mavenclinic` |
| Formation Bio | Greenhouse | `formationbio` |
| Fireblocks | Greenhouse | `fireblocks` |
| Fanatics | Greenhouse | `fanaticsinc` |
| Glossier | Greenhouse | `glossier` |
| Peloton | Greenhouse | `peloton` |
| Lyft | Greenhouse | `lyft` |
| Asana | Greenhouse | `asana` |
| Pinterest | Greenhouse | `pinterest` |
| Algolia | Greenhouse | `algolia` |
| Klaviyo | Greenhouse | `klaviyo` |
| Mixpanel | Greenhouse | `mixpanel` |
| Komodo Health | Greenhouse | `komodohealth` |

## Provider contract

All three adapters use anonymous GET requests to documented public endpoints. They retain only validated JOAM fields and the provider's canonical posting URL.

| Provider | Documented endpoint | Authentication | Canonical URL | Location and workplace semantics | Publication semantics |
|---|---|---|---|---|---|
| Greenhouse | `https://boards-api.greenhouse.io/v1/boards/{boardToken}/jobs` | None for public GET board data | `absolute_url` | `location.name` is the source location. Workplace type remains `unknown`; no detail-page request is made. | Optional `first_published` is retained when valid. |
| Ashby | `https://api.ashbyhq.com/posting-api/job-board/{boardName}` | None for the public posting endpoint | `jobUrl` | The primary `location` and `secondaryLocations` are considered. Listed jobs may retain documented workplace type, team, and department values when valid. | Optional `publishedAt` is retained when valid. |
| Lever | `https://api.lever.co/v0/postings/{site}?mode=json` | None for public postings | `hostedUrl` | `categories.location` and `categories.allLocations` are considered. Documented workplace type, team, and department values are retained when valid. | The current adapter does not assign a publication time because the response fields used here are not treated as canonical publication semantics. |

### NYC eligibility

A posting is eligible only when at least one provider-supplied primary or secondary location label contains the conservative term `New York`, `NYC`, or `Manhattan`, case-insensitively.

- A generic remote-US posting is excluded.
- A remote or hybrid posting with an explicit eligible NYC location remains eligible, but workplace type does not prove office attendance.
- The filter does not expand `New York` into Brooklyn, Queens, the Bronx, Staten Island, New Jersey, or a broader metro-area rule.
- An eligible posting is attached to the selected company's curated office anchor for map navigation only.

### Canonical HTTPS policy

Canonical posting links must resolve to validated HTTPS URLs supplied by the provider. Ashby `jobUrl` and Lever `hostedUrl` values must already be HTTPS.

Some Greenhouse custom boards were observed returning an HTTP `absolute_url` that permanently redirects to the identical URL over HTTPS. For that evidence-based case, the Greenhouse adapter upgrades only the protocol from HTTP to HTTPS. The host, path, query, and fragment remain unchanged. The application does not invent routes, swap domains, or perform arbitrary canonical URL rewriting.

## Browser cache and freshness

The production data source uses browser Cache Storage directly, without a service worker. It stores one versioned, normalized JSON snapshot per board and evaluates each snapshot against a six-hour TTL when job data loads on app mount or retry. Cached values contain only JOAM's normalized fields. Raw provider payloads and full descriptions are discarded before persistence.

- **Cold start:** Boards without cache entries are fetched before initial loading settles. Successful boards remain usable if another board fails.
- **Fresh cache:** On a load or retry, a board younger than six hours renders without a provider request.
- **Stale cache:** On a load or retry, a board six hours old or older revalidates during that load. Its cached snapshot renders immediately only when every configured board has a cache entry; if any board is uncached, initial loading awaits all initial provider work in both the stale-revalidation and missing-board fetch queues before the first aggregate ready or partial state is emitted.
- **Refresh failure with cache:** Valid cached jobs remain visible and the board is reported as stale.
- **Failure without cache:** That board is omitted, successful boards remain visible, and the interface reports partial data.
- **Total failure without cache:** The interface shows a job-data error with a retry action.

A board's `fetchedAt` timestamp records when a successful response was normalized. Each job's retrieval date is derived from that board timestamp, and the aggregate date is the oldest retrieval date among boards contributing data. Retrieval time is not proof that a posting remains open, and publication time is retained only when the provider exposes a field with the required semantics. The canonical posting remains the authority for current availability and full details.

## Runtime evidence and automation policy

On 2026-08-06, all 20 configured Greenhouse feeds returned successfully, and representative browser cross-origin requests to the Greenhouse provider API host were observed to succeed. This evidence does not claim that every configured feed request was individually CORS-verified. A fixed job total is intentionally not recorded because provider inventories change continuously.

Automation stays within documented public APIs:

- Greenhouse requests use the documented Job Board API. The API host's robots policy disallows `/embed/`, not the board endpoint used here.
- Lever requests use the documented Postings API. Requests are serialized per provider host, and Lever calls observe its advertised `Crawl-delay: 1`.
- Ashby's documented posting endpoint is intended to populate public careers pages. The application uses only that configured endpoint and performs no board discovery or crawling.

Standard Vitest and Playwright runs use the explicit deterministic source in `src/test/fixtures/job-data-source.ts` with `src/test/fixtures/job-dataset.ts`. They are zero-network for both job boards and maps, and they make no provider calls.

## Office anchors and map imagery

Primary NYC office addresses are hand-curated application data. Their coordinates were geocoded once and checked in; the runtime does not call a geocoder. An office anchor supports map navigation but is not a claim that a posting, team, or employee reports to that building.

Google Maps, Street View, Photorealistic 3D Tiles, and Aerial View load at runtime. Their imagery, Aerial View media, and short-lived signed media URLs are not persisted as thumbnails, downloads, screenshots, caches, or application data. Runtime imagery is not evidence of a posting's office assignment.

## Cloudflare boundary

A local PoC or low-traffic static Cloudflare Pages deployment can use direct browser requests. Browser Cache Storage is per visitor, so it does not reduce provider traffic across users.

Before meaningful public traffic, provider fetching should move behind a same-origin Cloudflare Worker or Pages Function that applies the same normalization contract and uses a shared cache. No Worker, Pages Function, deployment configuration, or shared cache is implemented yet.

## First-party references

- [Greenhouse Job Board API](https://developers.greenhouse.io/job-board.html)
- [Greenhouse API-host robots policy](https://boards-api.greenhouse.io/robots.txt)
- [Ashby public job posting API](https://developers.ashbyhq.com/docs/public-job-posting-api)
- [Lever Postings API](https://hire.lever.co/developer/documentation)
- [Lever API-host robots policy](https://api.lever.co/robots.txt)
