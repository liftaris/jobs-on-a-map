# Google Places Office-Anchor Design

**Status:** Historical design; superseded by the D1 office-address research hookup
**Superseded by:** `docs/plans/2026-08-14-d1-office-anchor-research-hookup.md` and `docs/data-sources.md`

The current system publishes fetched-evidence office addresses independently from optional U.S. Census placement. The autonomous Place-ID publication and map-refinement implementation was removed. Reintroducing it would require new implementation work plus the separate billing-account and terms review. This does not affect the surviving development comparator or runtime Google map and media features.
**Date:** 2026-08-11
**Scope:** Autonomous Google Place ID nomination for centroid employers, plus live map resolution

## Decision

Replace the proposed Cloudflare Agent, Brave Search, page-reading, model, and Census pipeline with one deterministic Google Places workflow.

The Worker searches at most one due centroid employer per scheduled tick. A result is accepted only when deterministic company identity, domain, place type, operating status, street-address, and NYC-location checks leave exactly one candidate. The Worker persists the Google Place ID and JOAM-owned run metadata, not Google Places address, coordinate, name, website, type, or response content.

The public feed carries the Place ID beside the existing centroid. When the Google map is loaded, the browser fetches current Place details and refines that company marker in memory. The checked-in centroid remains the honest fallback if the lookup is unavailable, stale, invalid, or ambiguous.

This is deliberately narrower than the superseded autonomous research design. It does not use an LLM, Cloudflare Agent, browser automation, a general web search provider, Google Agent Search, Census geocoding, or an internal curation UI.

This repository work ships disabled unless a Worker secret is supplied and does not authorize production use. Before production enablement, Kaio must confirm that the Google Maps billing account is non-EEA, publish the required Terms of Use and Privacy Policy notices, and obtain written Google confirmation that ancillary office anchors in an independently sourced jobs product do not violate the Core Services restriction on listings or directory services.[5][6]

An EEA billing account must not enable this design without a separate compliant review because current EEA Places terms restrict third-party Places content used with maps.[10][11]

## Why this boundary

Google Places policy prohibits prefetching, caching, or storing Places content outside documented exceptions, while Place IDs may be stored indefinitely.[1] JOAM therefore cannot copy a Places formatted address or coordinate into D1, KV, or the checked-in registry and call it a durable anchor.

Text Search requires an explicit field mask, and Google recommends requesting only needed fields to control response size and billing.[2] JOAM requests the transient fields needed to classify a candidate, then discards them.

The Maps JavaScript Place class supports live place search and detail retrieval in the browser.[3] JOAM uses that client-side surface only after its existing lazy Google map loads, preserving the current list-first mobile path and avoiding a Google Maps download merely to render job results.

The prior 37-company probe remains the capability baseline:

- 24 of 29 known exact anchors produced a company-specific Places match;
- one more produced only the correct building;
- none of the eight current centroid employers produced a strong company-domain-backed NYC corporate-office result.

The implementation must therefore be useful for future employers and rechecks without pretending it immediately resolves the current eight centroids.

## Approaches considered

### A. Persist Place IDs and resolve details live on the Google map — selected

This is policy-compatible, deterministic, and reuses JOAM's existing Google Maps runtime. It preserves centroids as durable fallbacks and keeps Google content transient.

### B. Persist Places addresses and coordinates in D1/KV

Rejected. It conflicts with the Places caching and storage restriction.[1]

### C. Keep Places as a manual probe only

Rejected. It does not provide the requested autonomous background capability or scale with employer growth.

## Product contract

1. Checked-in exact anchors always win.
2. Only employers whose checked-in anchor is `city-centroid` or `borough-centroid` are eligible.
3. A selected Place ID is a likely map refinement, not proof that a job belongs to that office.
4. The durable feed remains valid and usable without Google Places or a selected Place ID.
5. The browser never replaces the durable dataset. It creates an in-memory map-only exact office for the current page lifetime.
6. A failed live detail lookup leaves the original centroid marker and copy unchanged.
7. Google-derived address and coordinate fields never enter D1, KV, logs, fixtures captured from production, or Git.
8. Existing exact anchors are never searched, replaced, or downgraded by this system.

## Runtime architecture

```text
Existing scheduled Worker tick
    |
    +-- existing job refresh
    |
    +-- runNextPlacesAnchorLookup()
            |
            +-- reserve one due centroid in D1
            +-- Places Text Search (maximum two requests)
            +-- deterministic transient candidate validation
            +-- persist selected Place ID or generic completed-without-selection state
            +-- start/reuse normal feed refresh after selection

D1 registry_place_state
    |
    +-- company ID
    +-- selected Place ID
    +-- selection run ID and timestamp
    +-- suppression flag

Normal feed publication
    |
    +-- checked-in centroid office
    +-- optional company.officePlaceId

Lazy Google map in browser
    |
    +-- Place.fetchFields() for selected IDs
    +-- revalidate identity/location/type
    +-- in-memory exact/likely map marker
    +-- durable centroid fallback on any failure
```

No new Worker, Queue, KV namespace, Durable Object, Agent binding, AI model, browser binding, or database is added.

## Data model

### `office_place_runs`

Append-only run rows:

- `id`;
- `company_id`;
- trigger: `scheduled | manual | test`;
- registry version and baseline anchor fingerprint;
- query variant: `office | corporate-office`;
- state: `running | selected | completed | stale | failed`;
- operational outcome: `selected | no-selection | provider-unavailable | budget-exhausted | stale-registry`;
- optional selected Place ID;
- attempt count;
- start, completion, and next-eligible timestamps;
- bounded sanitized error code.

No query result title, snippet, formatted address, coordinate, website URI, type list, raw response, candidate count/rank, match score, or Google-derived acceptance/rejection reason is stored. `no-selection` is deliberately generic: it records only that the JOAM workflow completed without selecting a Place ID and does not distinguish no result, rejection, or ambiguity.

A partial unique index permits at most one `running` row. Run reservation and daily admission checks happen before an external request.

### `registry_place_state`

Mutable effective pointer with append-only history in `office_place_runs`:

- `company_id` primary key;
- `place_id`;
- `selected_run_id`;
- selected registry version and baseline anchor fingerprint;
- `selected_at`;
- `next_recheck_at`, no later than 12 months after selection;
- `suppressed`;
- `updated_at`.

Deleting an employer cascades its place state. Replacing the generated registry does not copy Places content into `registry_employers`.

Google recommends refreshing stored Place IDs that are more than 12 months old; the 11-month recheck keeps JOAM ahead of that boundary.[8]

### Feed contract

Increment the feed schema version and add optional `officePlaceId` to `Company`.

Rules:

- omitted for checked-in exact anchors;
- omitted when state is absent or suppressed;
- included only when the joined registry row is still a centroid;
- validated as a bounded non-empty opaque identifier;
- never accompanied by Google-derived address or coordinates.

The existing `company.office` union remains unchanged. This prevents transient Google data from masquerading as durable feed data.

The schema-version change also advances the KV feed key prefix. If `publication_state` points at an older feed schema, the route treats it as a cold miss and starts/streams a current refresh instead of surfacing a schema exception.

## Scheduled selection

The existing cron invokes job refresh and Places lookup as separate promises passed together to `context.waitUntil()`.

Eligibility, oldest due first:

1. current registry employer;
2. baseline anchor is a centroid;
3. no selected unsuppressed Place ID whose registry version/fingerprint still match and whose recheck date is still in the future;
4. no active run;
5. no unexpired cooldown;
6. fewer than four admitted runs in the current UTC day;
7. `GOOGLE_PLACES_API_KEY` is configured.

A missing key is a configuration-disabled state. It logs one structured event and performs no D1 mutation or network request.

Per-run budget:

- maximum two Text Search calls;
- maximum five returned candidates per call;
- 10-second timeout per request;
- 256 KiB decompressed response cap;
- one initial query: `<company> office New York NY`;
- one fallback query, only if the first has no acceptable candidate: `<company> corporate office New York NY`.

Cooldowns:

- selected: revalidate after 11 months while the baseline remains the same centroid;
- completed without selection: 30 days;
- provider unavailable: 24 hours;
- stale registry: immediately eligible under current state;
- suppressed: no automatic retry.

## Places request and transient parsing

Endpoint:

```text
POST https://places.googleapis.com/v1/places:searchText
```

Headers:

- `Content-Type: application/json`;
- `X-Goog-Api-Key` from the Worker secret;
- explicit `X-Goog-FieldMask`.

Field mask:

```text
places.id,
places.displayName,
places.formattedAddress,
places.addressComponents,
places.location,
places.businessStatus,
places.websiteUri,
places.primaryType,
places.types
```

Request:

- `textQuery` from the fixed query template;
- NYC `locationRestriction` rectangle;
- `pageSize: 5`;
- English language and US region.

The response reader streams with a hard byte cap rather than calling `response.text()` on an unbounded body, matching current Workers guidance.[4]

The key, request headers, response body, and Google fields are never logged.

## Deterministic acceptance

A candidate passes only when all checks pass:

1. non-empty Place ID;
2. `businessStatus` is `OPERATIONAL` or absent;
3. website hostname matches the employer's primary domain;
4. normalized display name contains the meaningful normalized employer name tokens;
5. formatted address is street-level and identifies New York City;
6. coordinates are inside JOAM's NYC bounds;
7. primary/type values do not identify a customer-facing venue or unrelated category;
8. the result is not a building-only identity.

Explicitly rejected categories include gym/fitness venue, store, restaurant, lodging, residential, transit, entertainment venue, and generic building results. A `corporate_office` type is positive evidence but not mandatory when domain, name, and location all agree.

Selection outcomes:

- exactly one accepted Place ID: select it;
- more than one distinct accepted Place ID: `ambiguous`;
- candidates exist but all fail deterministic validation: `rejected`;
- no candidates: `no-match`.

The fallback query runs only after `no-match` or `rejected`, never after ambiguity.

Those detailed outcomes exist only in memory while deciding whether to make the fallback request. Any terminal run without a selected Place ID persists the single generic `no-selection` outcome. Google terms prohibit creating durable content based on Google Maps Content, so JOAM does not persist scores, candidate counts/ranks, or reason codes that encode Google-returned facts.[5]

## Concurrency and stale-state safety

1. Reserve a run with the current registry version and a hash of the baseline anchor fields.
2. Perform Places requests outside a D1 transaction.
3. Before selection, reread the employer and active state.
4. Commit the Place ID only if the employer still exists, remains a centroid, its fingerprint matches, and no other active selection won.
5. Otherwise complete the run as `stale-registry`.

External requests are at-least-once. D1 selection is idempotent per run and exactly one active Place ID may win for a company.

## Browser live resolution

Add a focused map-layer resolver inside `GoogleMapsProvider`:

1. collect visible groups with `officePlaceId` and centroid offices;
2. use the loaded Places library to construct `Place` objects by ID;
3. call `fetchFields()` for display name, formatted address, address components, location, business status, website URI, primary type, types, and attributions;
4. repeat the server identity, primary-domain, status, type, street-address, and NYC checks;
5. derive borough from address components;
6. construct an in-memory `exact / likely` `CompanyOffice`;
7. pass refined groups only to `JobMap`.

Resolution is bounded to four concurrent requests and deduplicated per Place ID for the mounted map. Abort/stale guards prevent a prior group set from updating a later render.

The map keeps rendering while details resolve. Centroid markers are replaced independently as each valid result arrives. A rejected or failed result remains a centroid and emits no user-facing error because the durable data is still valid.

Google-derived address text is used only inside the Google map surface. Job cards, list/detail rail, static exports, Aerial View requests, and the feed continue to use durable registry anchors. The resolver requests `attributions` and renders every returned third-party provider name/link in the map-associated surface while leaving Google's built-in attribution unobscured.[7]

## Secret and configuration contract

- `GOOGLE_PLACES_API_KEY` is a Worker secret, never a Wrangler plaintext variable.
- `.dev.vars.example` documents the Worker secret name without a value and is used as the generated-type manifest;
- the existing browser `VITE_GOOGLE_MAPS_API_KEY` remains separate;
- production keys should use separate server and browser restrictions;
- generated Wrangler types include the secret name but never its value.

Cloudflare Workers do not provide a stable ordinary egress IP suitable for Google's server-key IP allowlist. The server key must therefore be separate, restricted to Places API (New), protected by strict Google quota/billing alerts, and treated as a residual production risk unless a stronger Google-supported credential path is adopted.[9]

No deployment or secret write is part of repository implementation.

## Error handling and observability

Structured logs contain only:

- event;
- run ID;
- company ID;
- query variant;
- attempt count;
- provider status class;
- outcome;
- duration;
- selected Place ID only after it is durably selected.

Sanitized provider errors distinguish timeout, response-too-large, rate-limited, authentication, server failure, malformed response, and network failure. Raw Google error bodies are not retained or returned publicly.

A provider failure never changes `registry_place_state` and never blocks the existing job refresh.

## Testing

### Pure Worker tests

- name and hostname normalization;
- NYC bounds and street-address validation;
- accepted corporate office;
- same-name wrong-domain rejection;
- customer-facing Peloton-style venue rejection;
- building-only result rejection;
- zero/one/multiple accepted results;
- response byte cap and timeout classification;
- query fallback rules;
- cooldown and daily budget admission;
- stale fingerprint rejection;
- exact anchor ineligibility;
- no persisted Google content.

### D1/Worker integration tests

- one scheduled tick admits at most one employer;
- run and selected Place ID persist atomically;
- registry replacement cascades removed state;
- exact registry upgrade shadows a selected Place ID;
- feed includes `officePlaceId` only for eligible centroid state;
- missing key is a zero-network no-op;
- Places failure does not block job refresh.

All standard tests use deterministic synthetic fixtures and no live Google calls.

### Browser tests

- feed validation accepts and rejects `officePlaceId` correctly;
- map resolver fetches each Place ID once;
- valid details create an in-memory exact/likely marker;
- invalid details keep the centroid;
- stale resolution cannot update a changed group set;
- test mode remains zero-network;
- map/list keyboard and marker behavior remain intact.

### Verification gates

- `bun run test:run`;
- `bun run test:worker`;
- `bun run lint`;
- `bun run typecheck`;
- `bun run build`;
- `bun run worker:types:check`;
- `bun run worker:dry-run`;
- targeted Playwright map tests when the local browser environment is available.

## Acceptance criteria

- A scheduled tick independently runs job refresh and at most one due Places lookup.
- Exact anchors are never eligible.
- A candidate is selected only after deterministic name, domain, status, type, street-address, and NYC checks leave one result.
- D1 and KV contain Place IDs and JOAM-owned state only, never other Places response content.
- Durable run state never records Google-derived match scores, candidate counts/ranks, or detailed acceptance/rejection reasons.
- The feed remains fully usable without a Place ID or Google availability.
- The lazy map resolves Place IDs live and refines only its in-memory marker groups.
- Failed, ambiguous, invalid, stale, or missing-key cases retain the centroid without breaking refresh.
- Standard tests are deterministic and make zero live provider calls.
- Production remains disabled until the billing account/terms gate, public Google notices, key restrictions, quotas, and attribution behavior are verified.
- The implementation adds no LLM, Cloudflare Agent, browser automation, general search API, or new deployed resource class.
- Nothing is deployed, pushed, or configured externally by repository implementation.

## Sources

[1] https://developers.google.com/maps/documentation/places/web-service/policies
[2] https://developers.google.com/maps/documentation/places/web-service/text-search
[3] https://developers.google.com/maps/documentation/javascript/place
[4] https://developers.cloudflare.com/workers/best-practices/workers-best-practices/
[5] https://cloud.google.com/maps-platform/terms
[6] https://cloud.google.com/maps-platform/terms/maps-service-terms
[7] https://developers.google.com/maps/documentation/javascript/policies
[8] https://developers.google.com/maps/documentation/places/web-service/place-id
[9] https://developers.google.com/maps/api-security-best-practices
[10] https://cloud.google.com/terms/maps-platform/eea/maps-service-terms
[11] https://cloud.google.com/terms/maps-platform/eea-places-api-permitted-uses
