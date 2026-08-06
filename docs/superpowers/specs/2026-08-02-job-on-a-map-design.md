# Job on a Map PoC Design

## Product goal

Build a polished, genuinely useful map-first browser for current openings at selected NYC technology companies. The PoC proves that real job listings become easier to evaluate when the company's physical office is the primary navigation unit.

The initial snapshot will contain at least 20 companies, at least 100 current openings, and one curated primary Manhattan office per company. Every opening at a selected company is eligible when its posting is NYC-labeled. A role that says only “New York, NY” is attached to that company's primary NYC office.

## Locked scope

### Included

- Responsive desktop and mobile experiences with equal product quality.
- Interactive Manhattan map and synchronized job-results list.
- Company markers containing a company logo and current job count.
- Keyword search across job title and company name.
- Selecting a marker filters and focuses the list on that company.
- Selecting a result exposes useful metadata and a direct link to the canonical posting.
- A static, checked-in snapshot of real openings from public company job boards.
- Building-aware handling when multiple companies occupy the same address.
- Loading, empty, and map-unavailable states.
- Keyboard navigation, visible focus, reduced-motion behavior, and touch targets.

### Deferred

- Commute estimation and origin entry.
- Hybrid and in-office schedule data.
- Building/tower search.
- Department, salary, seniority, and other advanced filters.
- Authentication, saved jobs, alerts, applications, or user profiles.
- Automated refresh or a reusable ingestion pipeline.
- Five-borough dataset coverage. The schema supports it, but the snapshot is Manhattan-focused.

## Technical decisions

### React over Solid

Use React with Vite and TypeScript. The map renderer owns pan/zoom performance, while the application framework mainly coordinates search, selection, and responsive UI. React has the stronger mapping-wrapper, component, testing, and accessibility ecosystem for this PoC. Solid's fine-grained reactivity is attractive, but it does not remove the dominant WebGL map work and would require more custom integration surface.

### Google Maps with selected-office Street View, compact 3D, and Aerial View

Use Google Maps JavaScript as the sole production map renderer. Google Advanced Markers host the existing logo/count controls while the application's projection-independent packing algorithm preserves individual company identity instead of hiding dense results behind numbered clusters.[5][6]

The persistent right pane reuses its one Google map instance for selected-office Street View. One compact focused-company preview lazy-loads Google's raw Photorealistic 3D Tiles through deck.gl with a fixed, non-interactive camera; the API key is sent only in the documented request header and provider attribution remains visible.[7]

The expanded desktop detail seam instead mounts a 16:9 Google Aerial View API surface for the curated office address.[8] An active flyover uses a native video that autoplays muted and inline, retains controls, and does not loop; processing, unavailable, failed, and request-error results remain explicit statuses in that same slot. There is no expanded 3D fallback, `renderVideo` call, automatic polling, or persistence of Aerial View media or signed URLs.

The production runtime requires a billing-enabled, referrer-restricted browser key plus a Google Map ID, with the Maps JavaScript API, Map Tiles API, and Aerial View API enabled. Standard unit and browser suites use deterministic zero-network map and Aerial View adapters. Commute routing remains deferred; no distance, travel-time, or transit claim is inferred from the map or flyover.

### Static data over Supabase

Use a typed checked-in data module, not Supabase. The PoC has no auth, writes, personalization, server filtering, or refresh pipeline. A remote database would add latency, credentials, failure states, and deployment setup while providing no user-facing capability. The data boundary will be a small repository interface so Supabase can replace the static adapter without changing UI components when live updates become necessary.

### Public ATS endpoints for source acquisition

Use the companies' canonical job pages and their documented public board feeds to assemble the one-time snapshot. Greenhouse GET board data is public and requires no authentication.[1] Ashby's public posting endpoint exposes published jobs, workplace type, description, location, and optional compensation.[2] Lever's public Postings API exposes location, team/department, workplace type, salary range, and canonical URLs.[3] The finished dataset is hand-reviewed and checked in; no collector is shipped.

## Information architecture

### Desktop

A full-height application shell has three horizontal bands:

1. A compact masthead containing only the monogram and product name.
2. A search/control bar.
3. A two-pane workspace: a one-column results/detail rail and a persistent map on the right.

The results rail scrolls independently. The map remains spatially stable. Hovering or focusing a job emphasizes its company marker. Selecting a marker scrolls the first matching job into view and applies a temporary company focus that the user can clear. Selecting a job card replaces the list rail with an expanded detail sidebar rather than covering the map. The sidebar has a back action, company identity, office address, publication date, a canonical posting link, and the selected company's other NYC listings at the same office address.

### Mobile

The header and search remain fixed. A Map/List segmented control switches between two full-height primary views; neither is a reduced desktop panel. Selecting a map marker opens a compact bottom sheet with company identity, office address, job count, and a “View jobs” action that switches to the filtered list. The selected job opens a detail sheet with office address, publication date, a canonical-source action, and the company's other NYC listings at the same office address.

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
- Selected state expands to show company name.
- Accessible name: “{Company}, {N} open jobs, {address}.”

### Constellation decluttering

Do not replace offices with conventional anonymous numbered circles. On every settled map frame:

1. Project visible office coordinates into screen pixels.
2. Detect marker collisions within a deterministic radius.
3. Keep non-colliding markers at the exact anchor.
4. Fan colliding markers into a compact radial or spiral “constellation” around the group's projected center.
5. Preserve every company logo and count at the current zoom.
6. Keep the selected or keyboard-focused marker above the group.
7. Recompute only after map movement settles, avoiding jitter during pan/zoom.

This follows the useful part of marker collision systems, which prioritize markers using explicit collision behavior,[5] but avoids hiding lower-priority companies. For exact co-tenants, the initial state is a building stack with visible mini-logos; activation expands the stack in place. Spiderfying is specifically designed for points that still overlap at maximum zoom.[14]

### Accessibility

Markers are true buttons mirrored by list results. Arrow keys move among visible markers, Enter selects, Escape clears company focus, and focus returns predictably after mobile sheets close. This matches the Maps guidance that clickable markers need keyboard interaction, screen-reader titles, and sufficiently large targets.[6]

## Components and boundaries

- `data/jobs.ts`: immutable typed snapshot.
- `data/repository.ts`: query adapter for keyword filtering, company grouping, and result counts.
- `lib/marker-layout.ts`: pure projection-independent collision grouping and constellation offsets.
- `components/map/job-map.tsx`: Google map lifecycle, camera, packed markers, and Map/Street View mode surface.
- `components/map/street-view-controller.tsx`: one managed selected-office panorama.
- `components/three-d/`: compact-only lazy Photorealistic 3D Tiles preview, attribution, and fixed non-interactive camera.
- `components/aerial-view/`: Aerial View lookup, native video/status lifecycle, and zero-network test surface.
- `components/map/company-marker.tsx`: visual and accessible marker button.
- `components/search/search-bar.tsx`: controlled keyword query and clear action.
- `components/jobs/job-list.tsx`: virtualizable result rail and empty state.
- `components/jobs/job-card.tsx`: compact listing summary.
- `components/jobs/desktop-job-detail-panel.tsx`: expanded desktop detail sidebar and related listings.
- `components/jobs/job-detail-sheet.tsx`: mobile metadata view, canonical source link, and related listings.
- `components/layout/desktop-workspace.tsx`: list/detail rail plus persistent map composition.
- `components/layout/mobile-workspace.tsx`: map/list switching and bottom sheets.
- `store/use-job-search.ts`: URL-backed query and selection state.

Shadcn primitives provide Button, Input, Badge, Card, ScrollArea, Sheet, Drawer, and Tooltip behavior. Product-specific map and job components compose those primitives rather than restyling ad hoc controls.

The product uses shadcn's default Slate token palette in light mode. Product-specific `paper` and `ink` aliases bridge older component classes to the Slate semantic tokens; they do not define a second theme.

## Data model

```ts
type Company = {
  id: string
  name: string
  domain: string
  logoPath: string
  office: {
    label: string
    address: string
    building?: string
    latitude: number
    longitude: number
  }
}

type Job = {
  id: string
  companyId: string
  title: string
  locationLabel: string
  team?: string
  workplaceType?: "onsite" | "hybrid" | "remote" | "unknown"
  salary?: { min: number; max: number; currency: "USD"; interval: "year" }
  source: "greenhouse" | "ashby" | "lever" | "company"
  sourceUrl: string
  publishedAt?: string
  capturedAt: string
}
```

`workplaceType` is retained because public ATS feeds already expose it, but no policy filter or schedule claim is shown in this phase. Hybrid days-per-week is a distinct future field and must never be inferred from workplace type.

## State and data flow

1. Load the static dataset synchronously.
2. Parse `q`, `company`, and `view` from the URL.
3. Normalize the keyword and filter title/company with deterministic case-insensitive matching.
4. Group filtered jobs by company and derive marker counts.
5. Render markers only for companies with at least one filtered result.
6. Synchronize hover/focus/selection between the map and list without coupling component internals.
7. Preserve search and company focus in the URL so refresh and sharing reproduce the view.

## Error handling

- A map style/network failure shows a designed error panel while the fully functional results list remains available.
- A missing logo renders a deterministic local monogram, never a broken image.
- Invalid URL parameters are ignored and replaced on the next state change.
- Stale source links remain visibly labeled as external; the app does not claim an opening is live beyond the dataset capture date.
- No silent fallback data or fabricated salary, policy, address, or job metadata.

## Testing

- Unit tests for query normalization, title/company matching, grouping, URL-state parsing, and collision-layout determinism.
- Component tests for search, clear, empty state, marker/list selection synchronization, keyboard actions, and mobile view switching.
- Browser tests at desktop and mobile widths for first render, search, marker focus, list navigation, sheets, and external links.
- Accessibility checks for names, roles, focus order, contrast, touch size, and reduced motion.
- Production build, lint, typecheck, unit tests, and browser smoke tests must all pass before delivery.

## Acceptance criteria

- At least 20 companies and 100 real NYC openings appear from the checked-in snapshot.
- Every company has a curated Manhattan office, local logo asset or monogram fallback, and at least one opening.
- Search updates both list and marker counts immediately.
- No conventional anonymous numbered cluster is used.
- A dense Midtown view remains usable without requiring zoom to identify companies.
- Desktop and mobile each provide complete search, map, list, selection, related-company-listing, and outbound-application flows.
- On desktop, opening a card replaces the one-column list rail with an expanded detail sidebar while preserving the map.
- The app can run from a fresh checkout with documented Google credentials; standard automated tests run without credentials or Google requests.

## Sources

[1] https://developers.greenhouse.io/job-board.html
[2] https://developers.ashbyhq.com/docs/public-job-posting-api
[3] https://github.com/lever/postings-api
[4] https://developers.google.com/maps/billing-and-pricing/pricing
[5] https://developers.google.com/maps/documentation/javascript/advanced-markers/collision-behavior
[6] https://developers.google.com/maps/documentation/javascript/advanced-markers/accessible-markers
[7] https://developers.google.com/maps/documentation/tile/3d-tiles
[8] https://developers.google.com/maps/documentation/aerial-view/overview
[14] https://github.com/jawj/OverlappingMarkerSpiderfier
