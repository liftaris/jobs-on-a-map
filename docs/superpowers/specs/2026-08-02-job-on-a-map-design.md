# Job on a Map PoC Design

> **Data architecture update, 2026-08-07:** The acquisition, fixed-registry, Manhattan-only, browser-cache, and Cloudflare-deferred decisions in this historical document are superseded by [`2026-08-06-expanded-employer-worker-feed-design.md`](2026-08-06-expanded-employer-worker-feed-design.md). The product, visual, data-honesty, and accessibility contracts remain in force unless the newer design explicitly replaces them.

## Product goal

Build a polished, genuinely useful map-first browser for current openings at selected NYC technology companies. The PoC proves that real job listings become easier to evaluate when the company's physical office is the primary navigation unit.

The runtime uses a curated registry of 20 companies, with one primary Manhattan office anchor and one reviewed public board identifier per company. It loads NYC-eligible openings directly from anonymous job-board APIs, so the number of visible openings changes with provider inventory and has no fixed product contract. A role is eligible only when its provider-supplied location includes `New York`, `NYC`, or `Manhattan`; an eligible role is attached to the company's office anchor without claiming a verified office assignment.

## Locked scope

### Included

- Responsive desktop and mobile experiences with equal product quality.
- Interactive Manhattan map and synchronized job-results list.
- Company markers containing a company logo and current job count.
- Keyword search across job title and company name.
- Selecting a marker filters and focuses the list on that company.
- Selecting a result exposes useful metadata and a direct link to the canonical posting.
- Direct anonymous browser loading through Greenhouse, Ashby, and Lever adapters. The current 20-company registry is Greenhouse-backed.
- A per-board browser cache that evaluates a six-hour TTL when job data loads on app mount or retry, with stale-while-revalidate behavior.
- Building-aware handling when multiple companies occupy the same address.
- Loading, partial-data, stale-data, total job-data failure, empty, and map-unavailable states.
- Keyboard navigation, visible focus, reduced-motion behavior, and touch targets.

### Deferred

- Commute estimation and origin entry.
- Hybrid and in-office schedule data.
- Building/tower search.
- Department, salary, seniority, and other advanced filters.
- Authentication, saved jobs, alerts, applications, or user profiles.
- A scheduled or server-side collector, shared cache, same-origin Cloudflare Worker, or Pages Function. The browser instead evaluates each board's six-hour TTL when job data next loads on app mount or retry; no in-page timer refreshes an already-open page.
- Five-borough registry coverage. The schema supports it, but the curated office anchors and eligibility boundary remain Manhattan-focused.

## Technical decisions

### React over Solid

Use React with Vite and TypeScript. The map renderer owns pan/zoom performance, while the application framework mainly coordinates search, selection, and responsive UI. React has the stronger mapping-wrapper, component, testing, and accessibility ecosystem for this PoC. Solid's fine-grained reactivity is attractive, but it does not remove the dominant WebGL map work and would require more custom integration surface.

### Google Maps with selected-office Street View, vector perspective, and Aerial View

Use Google Maps JavaScript as the sole production map renderer. Google Advanced Markers host the existing logo/count controls while the application's projection-independent packing algorithm preserves individual company identity instead of hiding dense results behind numbered clusters.[5][6]

The persistent right pane reuses its one Google map instance for selected-office Street View. In expanded job details, “Zoom to Location” returns that standard roadmap to the selected office and applies a close zoom plus vector-map tilt. This is the ordinary Maps JavaScript vector renderer, not satellite imagery, `Map3D`, deck.gl, or Photorealistic 3D Tiles.[7]

The expanded desktop detail seam instead mounts a 16:9 Google Aerial View API surface for the curated office address.[8] An active flyover uses a native video that autoplays muted and inline, retains controls, and does not loop; processing, unavailable, failed, and request-error results remain explicit statuses in that same slot. There is no expanded 3D fallback, `renderVideo` call, automatic polling, or persistence of Aerial View media or signed URLs.

The production runtime requires a billing-enabled, referrer-restricted browser key plus a vector Google Map ID, with the Maps JavaScript API and Aerial View API enabled. Standard unit and browser suites use deterministic zero-network map and Aerial View adapters. Commute routing remains deferred; no distance, travel-time, or transit claim is inferred from the map or flyover.

### Curated registry and direct board data instead of Supabase

Use a typed checked-in company registry plus a direct browser job-data source, not Supabase. The PoC has no auth, writes, personalization, server filtering, backend, or database. A remote database would add credentials and deployment setup without providing a user-facing capability. Provider results are normalized behind one data boundary, stored per board in browser Cache Storage, and evaluated against a six-hour TTL when job data loads on app mount or retry. The pure repository receives the current dataset, so search, map, and job components do not depend on provider payloads.

### Public ATS endpoints for runtime acquisition

Load reviewed company boards from documented anonymous Greenhouse, Ashby, and Lever posting endpoints.[1][2][3] The current registry uses Greenhouse for all 20 companies; Ashby and Lever adapters are available for future reviewed entries. Adapters own endpoint construction, response validation, conservative NYC filtering, field mapping, and canonical URL selection. Board identifiers are curated rather than discovered, and the application performs no broad crawl. Raw provider payloads and full descriptions are discarded after normalization. There is no scheduled or server-side collector.

### Browser cache and Cloudflare traffic boundary

Use versioned browser Cache Storage entries per board. A fresh entry is reused without a provider request when the data source loads within six hours of its fetch. A stale entry revalidates during the next load or retry. It renders immediately only when no configured board is missing cache; otherwise initial loading awaits all initial provider work in both the stale-revalidation and missing-board fetch queues before the first aggregate ready or partial state is emitted. A failed refresh never replaces valid cached data. Cache Storage is per visitor, so direct browser requests are acceptable for local use and a low-traffic static Cloudflare Pages deployment only. Before meaningful public traffic, provider fetching should move behind a same-origin Cloudflare Worker or Pages Function with a shared cache. That server boundary and shared cache are deferred and are not implemented in this PoC.

## Information architecture

### Desktop

A full-height application shell has three horizontal bands:

1. A compact masthead containing only the monogram and product name.
2. A search/control bar.
3. A two-pane workspace: a one-column results/detail rail and a persistent map on the right.

The results rail scrolls independently. Each company header sticks to the top of the rail while its jobs remain in view and toggles that company's rows when activated. Up and Down move through visible company headers and primary job actions. The map remains spatially stable. Hovering or focusing a job emphasizes its company marker. Selecting a marker preserves all other search-matching groups, reopens its group when necessary, and scrolls that header into view. Selecting a job card replaces the list rail with an expanded detail sidebar rather than covering the map and pans to its office without reducing the current zoom. The sidebar has a back action, company identity, a “Zoom to Location” action, office address, publication date, a canonical posting link, and the selected company's other NYC listings. Map and Street View mode controls appear only while this expanded detail view is open.

### Mobile

The header and search remain fixed. A Map/List segmented control switches between two full-height primary views; neither is a reduced desktop panel. Selecting a map marker opens a compact bottom sheet with company identity, office address, job count, and a “View jobs” action that switches to the filtered list. The selected job opens a detail sheet with office address, publication date, a canonical-source action, and the company's other NYC listings.

## Visual direction

Use a cartographic editorial aesthetic rather than a generic SaaS dashboard:

- Deep ink/navy shell, desaturated teal surfaces, crisp cyan focus accents.
- Warm off-white result cards to create a paper-on-map contrast.
- Compact monospace for metadata, counts, addresses, and controls; a restrained grotesk display face for titles.
- Thin map-grid and coordinate motifs, sharp 10–14px radii, and deliberate borders.
- Company color appears only inside logo tiles. The rest of the interface remains controlled.
- Motion is short and functional: marker expansion, list synchronization, and mobile sheet transitions. Reduced-motion removes camera flights and spring effects.

## Smart marker system

The geographic entity is a company office, not an individual job. There are only 20–30 office points even when the result list contains hundreds of jobs.

### Marker anatomy

- 42px logo tile.
- Attached count tab with the number of matching openings.
- An inert point at the exact curated office coordinate beneath the identity marker.
- Selected state expands to show company name.
- Accessible name: “{Company}, {N} open jobs, {address}.”

### Constellation decluttering

Do not replace offices with conventional anonymous numbered circles. On every settled map frame:

1. Project visible office coordinates into screen pixels.
2. Detect marker collisions within a deterministic radius.
3. Keep non-colliding markers immediately above their exact anchor point.
4. Fan colliding markers into a compact radial or spiral “constellation” around the group's projected center.
5. Preserve every company logo and count at the current zoom.
6. Keep the selected or keyboard-focused marker above the group.
7. Recompute only after map movement settles, avoiding jitter during pan/zoom.

This follows the useful part of marker collision systems, which prioritize markers using explicit collision behavior,[5] but avoids hiding lower-priority companies. For exact co-tenants, the initial state is a building stack with visible mini-logos; activation expands the stack in place. Spiderfying is specifically designed for points that still overlap at maximum zoom.[14]

### Accessibility

Markers are true buttons mirrored by list results. Arrow keys move among visible markers, Enter selects, Escape clears company focus, and focus returns predictably after mobile sheets close. This matches the Maps guidance that clickable markers need keyboard interaction, screen-reader titles, and sufficiently large targets.[6]

## Components and boundaries

- `data/company-registry.ts`: curated company identities, board identifiers, logos, and office anchors.
- `data/job-boards/`: Greenhouse, Ashby, and Lever adapters, normalized validation, per-board browser cache, and the asynchronous data source.
- `data/repository.ts`: pure query adapter for keyword filtering, company grouping, and result counts over the current dataset.
- `lib/marker-layout.ts`: pure projection-independent collision grouping and constellation offsets.
- `components/map/job-map.tsx`: Google map lifecycle, camera, packed markers, and Map/Street View mode surface.
- `components/map/street-view-controller.tsx`: one managed selected-office panorama.
- `components/aerial-view/`: Aerial View lookup, native video/status lifecycle, and zero-network test surface.
- `components/map/company-marker.tsx`: visual and accessible marker button.
- `components/search/search-bar.tsx`: controlled keyword query and clear action.
- `components/jobs/job-list.tsx`: grouped result rail, sticky/collapsible sections, marker-driven scrolling, keyboard movement, and empty state.
- `components/jobs/job-card.tsx`: compact listing summary.
- `components/jobs/desktop-job-detail-panel.tsx`: expanded desktop detail sidebar and related listings.
- `components/jobs/job-detail-sheet.tsx`: mobile metadata view, canonical source link, and related listings.
- `components/layout/desktop-workspace.tsx`: list/detail rail plus persistent map composition.
- `components/layout/mobile-workspace.tsx`: map/list switching and bottom sheets.
- `hooks/use-job-data.ts`: loading, ready, stale, partial, error, and retry lifecycle for the browser data source.
- `hooks/use-job-search.ts`: dataset-backed URL query and selection state.

Shadcn primitives provide Button, Input, Badge, Card, ScrollArea, Sheet, Drawer, and Tooltip behavior. Product-specific map and job components compose those primitives rather than restyling ad hoc controls.

The product uses shadcn's default Slate token palette in light mode. Product-specific `paper` and `ink` aliases bridge older component classes to the Slate semantic tokens; they do not define a second theme.

## Data model

```ts
type BoardConfig =
  | { provider: "greenhouse"; boardToken: string }
  | { provider: "ashby"; boardName: string }
  | { provider: "lever"; site: string }

type Company = {
  id: string
  name: string
  domain: string
  logoPath: string
  office: {
    label: string
    address: string
    latitude: number
    longitude: number
  }
}

type CompanyRegistryEntry = Company & {
  board: BoardConfig
}

type Job = {
  id: string
  companyId: string
  title: string
  locationLabel: string
  team?: string
  department?: string
  workplaceType: "onsite" | "hybrid" | "remote" | "unknown"
  salary?: { min: number; max: number; currency: "USD"; interval: "year" }
  source: "greenhouse" | "ashby" | "lever" | "company"
  sourceUrl: string
  publishedAt?: string
  capturedAt: string
}

type BoardSnapshot = {
  cacheKey: string
  companyId: string
  provider: "greenhouse" | "ashby" | "lever"
  fetchedAt: string
  jobs: Job[]
}

type Dataset = {
  capturedAt: string
  companies: Company[]
  jobs: Job[]
}
```

`workplaceType` is retained because public ATS feeds already expose it, but no policy filter or schedule claim is shown in this phase. Hybrid days-per-week is a distinct future field and must never be inferred from workplace type. `fetchedAt` is the successful board retrieval time, each job's `capturedAt` is the date derived from that value, and the aggregate dataset date is the oldest retrieval date among boards currently contributing jobs. None of those values proves that a posting remains open; the canonical posting is authoritative.

## State and data flow

1. Read and validate the versioned Cache Storage entry for each reviewed registry board.
2. Reuse entries younger than six hours without network activity.
3. On a load or retry, revalidate entries six hours old or older. Render cached stale entries immediately only when every configured board has cache; if any board is uncached, keep initial loading pending until all initial provider work in both the stale-revalidation and missing-board fetch queues settles, then emit the first aggregate ready or partial state.
4. Aggregate successful and valid cached boards in registry order. Surface a partial warning when an uncached board fails, or a total error with retry when no board contributes data.
5. Pass the current normalized dataset into the pure repository and `useJobSearch`.
6. Parse `q`, `company`, and `view` from the URL.
7. Normalize the keyword, filter title/company with deterministic case-insensitive matching, group jobs by company, and derive marker counts.
8. Render markers only for companies with at least one filtered result and synchronize hover, focus, and selection between the map and list.
9. Preserve search and company focus in the URL so refresh and sharing reproduce the view.

## Error handling

- A map style/network failure shows a designed error panel while the fully functional results list remains available.
- A missing logo renders a deterministic local monogram, never a broken image.
- Invalid URL parameters are ignored and replaced on the next state change.
- A failed board refresh retains valid cached data and marks that board stale.
- A failed never-cached board is omitted while successful boards remain visible with a partial-data warning.
- If every board is unavailable without cache, the shell shows a dedicated job-data error and retry action.
- Retrieval and publication dates are labeled conservatively; the app does not claim that a listing is live merely because it was recently fetched.
- No silent fallback data or fabricated salary, policy, address, or job metadata.

## Testing

- Unit tests for provider adapters, NYC filtering, six-hour cache behavior, partial and stale failure paths, query normalization, title/company matching, grouping, URL-state parsing, and collision-layout determinism.
- Component tests for search, clear, empty state, marker/list selection synchronization, keyboard actions, and mobile view switching.
- Browser tests at desktop and mobile widths for first render, search, marker focus, list navigation, sheets, and external links.
- Accessibility checks for names, roles, focus order, contrast, touch size, and reduced motion.
- Standard Vitest and Playwright suites use explicit deterministic test sources and make no map or job-board network requests. The opt-in billable Google-live smoke test uses production Google Maps and Aerial View adapters with deterministic fixture jobs and makes no job-board provider requests.
- Production build, lint, typecheck, unit tests, and browser smoke tests must all pass before delivery.

## Acceptance criteria

- The curated 20-company registry loads its current Greenhouse boards through the direct anonymous browser data source. Ashby and Lever remain supported adapter options for reviewed future entries.
- Every registry company has a curated Manhattan office anchor, local logo asset or monogram fallback, and reviewed board identifier. No fixed opening count or per-company opening minimum is asserted against changing provider inventory.
- On app mount or retry, fresh per-board cache entries under six hours old make no provider request; stale entries revalidate. Stale snapshots render immediately only when every configured board has cache, and valid cached data remains available if refresh fails.
- A never-cached board failure produces truthful partial or total-error behavior rather than fallback listings.
- Search updates both list and marker counts immediately.
- No conventional anonymous numbered cluster is used.
- A dense Midtown view remains usable without requiring zoom to identify companies.
- Desktop and mobile each provide complete search, map, list, selection, related-company-listing, and outbound-application flows.
- On desktop, opening a card replaces the one-column list rail with an expanded detail sidebar while preserving the map.
- The app requires no job-data key, backend, or database. The production map runtime uses documented Google credentials.
- Standard automated tests run without credentials, Google requests, or job-board provider requests. The Google-live smoke test remains explicit, opt-in, and billable because it uses production Google Maps and Aerial View adapters; its jobs remain deterministic fixtures.
- A same-origin Cloudflare Worker or Pages Function and shared cache remain deferred and unimplemented.

## Sources

[1] https://developers.greenhouse.io/job-board.html
[2] https://developers.ashbyhq.com/docs/public-job-posting-api
[3] https://github.com/lever/postings-api
[4] https://developers.google.com/maps/billing-and-pricing/pricing
[5] https://developers.google.com/maps/documentation/javascript/advanced-markers/collision-behavior
[6] https://developers.google.com/maps/documentation/javascript/advanced-markers/accessible-markers
[7] https://developers.google.com/maps/documentation/javascript/vector-map
[8] https://developers.google.com/maps/documentation/aerial-view/overview
[14] https://github.com/jawj/OverlappingMarkerSpiderfier
