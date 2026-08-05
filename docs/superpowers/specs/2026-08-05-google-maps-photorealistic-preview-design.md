# Google Maps and Photorealistic Building Preview Design

**Date:** 2026-08-05
**Status:** Approved interaction design
**Repository:** `/home/kaio/Dev/job-on-a-map`

## Goal

Replace the MapLibre/OpenFreeMap runtime with Google Maps and add a deliberately small experiment using Google's raw Photorealistic 3D Tiles:

1. A compact, inert 3D building preview beside the focused company header.
2. A wider, interactive 3D building preview in the existing desktop job-detail sidebar.
3. Clicking either preview switches the persistent right pane from the Google job map to Street View facing the selected office.

The feature borrows only the `3D Tile Preview` seam from Kaio's lo-fi Excalidraw design at `/home/kaio/Documents/self/Jobs on a Map/lo-fi design.md`. It does not import the design's unsupported compensation, experience, description, or alternate card-state content.

## Locked decisions

- Google Maps JavaScript replaces MapLibre completely. There is no legacy map-provider toggle or production fallback.
- The 3D previews use the Map Tiles API's Photorealistic 3D Tiles through deck.gl, not Google Immersive Maps and not CesiumJS.
- The compact preview is inert and clickable.
- The expanded preview accepts pointer and keyboard camera interaction.
- Only the focused/selected company receives a live compact preview.
- Exactly one Photorealistic 3D Tiles renderer is mounted at a time.
- Opening a job replaces the compact company-focus surface with the expanded detail sidebar, so the compact and expanded previews never coexist.
- Street View uses the selected company's curated office anchor. It does not claim that every posting is assigned to that exact office.
- Google imagery is never screenshotted, cached, persisted, or converted into a static thumbnail. A later static-preview product requires explicitly supported media or imagery with persistence rights.
- Existing list, search, detail, data honesty, focus, mobile, and accessibility contracts remain.
- The current uncommitted marker-sizing edit is user work. Preserve it before implementation and port its intended visual treatment rather than overwriting it.

## Out of scope

- Live data ingestion, Supabase, auth, commute routing, or new search filters.
- A full-screen globe or general-purpose 3D explorer.
- A live 3D preview for every visible company group.
- Photorealistic 3D Tiles as the primary right-pane map.
- Persisted imagery or generated thumbnails from Google content.
- Salary, years of experience, hybrid policy, benefits, or descriptions not present in the source data.
- Mobile 3D interaction in this slice. Mobile keeps the complete list/map/detail flow and Google map migration, but the raw 3D preview is desktop-only.

## Provider setup

Local configuration lives in ignored `.env.local`:

```dotenv
VITE_GOOGLE_MAPS_API_KEY=...
VITE_GOOGLE_MAPS_ID=...
```

Required Google APIs:

- Maps JavaScript API
- Map Tiles API

The browser key must be restricted by HTTP referrer and restricted to those APIs. Cloud quotas and budget alerts should cap accidental Map Tiles traffic. The Google Map ID supplies the cloud-styled dark vector map; it is not used by the raw 3D tile renderer.

No key values may be logged, committed, copied into screenshots, or included in test artifacts.

## Architecture

### Application provider

Wrap the application in `APIProvider` from `@vis.gl/react-google-maps` using `VITE_GOOGLE_MAPS_API_KEY`. Keep the key lookup in a small configuration module that distinguishes:

- configured production/development runtime
- explicit Playwright test adapter
- missing-key error state

A missing key does not blank the application. Search and results remain usable while the map pane shows a designed configuration error.

### Right-pane controller

Replace the current MapLibre-specific `JobMap` with a Google-backed map component while keeping its existing prop contract wherever possible:

```ts
type JobMapProps = {
  groups: CompanyWithJobs[]
  selectedCompanyId?: string
  highlightedCompanyId?: string
  onSelectCompany: (companyId: string) => void
  onClearCompany: () => void
  onHighlightCompany: (companyId?: string) => void
  className?: string
}
```

Add a right-pane view state:

```ts
type OfficeViewMode = 'map' | 'street-view'
```

The pane exposes a shadcn `ToggleGroup` labeled `Map` and `Street View`:

- `Map` shows the normal Google job map.
- `Street View` uses the map's single managed `StreetViewPanorama` and preserves the 2D map camera underneath.
- Street View is disabled until a company is selected.
- Activating either 3D preview selects its company and changes the mode to `street-view`.
- Returning to `map` hides the panorama without reconstructing the map.

### Google job markers

Use Google Advanced Markers for the current company logo/count controls. Preserve the existing marker component semantics:

- true button
- company, matching-job count, and address in its accessible name
- selected expansion only
- pointer and keyboard highlight ownership
- Enter selection and Escape clearing
- visible-only arrow-key order
- deterministic focus transfer if map movement hides the focused marker

Preserve the no-anonymous-cluster product contract. Port the current screen-space layout rather than relying on Google's collision behavior to hide companies:

1. A minimal `OverlayView` exposes Google projection into div pixels after `idle`.
2. Visible company anchors are projected to screen pixels.
3. The existing pure `layoutMarkers` function produces offsets.
4. Offset wrappers remain attached to true `AdvancedMarker` coordinates.
5. Browser tests measure the actual marker rectangles after the Google migration.

The current marker-sizing work changes the rendered bounds. Update layout constants from measured marker geometry rather than retaining obsolete 42px assumptions.

### Street View

Create one panorama object from `map.getStreetView()` and reuse it throughout the mounted map lifetime.

When Street View opens:

1. `StreetViewService.getPanorama()` requests the nearest panorama within a bounded radius of the office anchor.
2. If coverage exists, compute the heading from panorama location toward the office using the Maps JavaScript geometry library.
3. Set position, point of view, and visibility on the existing panorama.
4. If no panorama is available, show a local right-pane message and a `Return to map` action.

Company or job changes update the existing panorama; they do not construct additional panorama objects.

### Photorealistic 3D preview

Create one reusable desktop component:

```ts
type PhotorealisticBuildingPreviewProps = {
  company: Company
  size: 'compact' | 'expanded'
  onOpenStreetView: (companyId: string) => void
}
```

Implementation:

- Dynamically import `@deck.gl/react`, `@deck.gl/core`, `@deck.gl/geo-layers`, and the 3D Tiles loader path only when the component mounts.
- Use `Tile3DLayer` with Google's root tileset URL and pass the configured browser key through the `X-GOOG-API-KEY` fetch header, not a query string that can leak into logs.
- Center the camera on the company's office coordinates with a pitched, oblique building view.
- Cap pixel ratio to control GPU and tile demand.
- Destroy the deck instance and abort outstanding loads on unmount.
- Surface the tileset's current Google copyright attribution in a visible, unobscured overlay; do not hardcode or discard renderer credits.
- Do not cache or persist fetched Google content.

#### Compact state

- Lives beside the identity content in the focused company banner.
- Fixed camera and no pointer/keyboard camera controller.
- Canvas is non-interactive and treated as visual content inside a real button.
- Button accessible name: `Open Street View for {company}`.
- Activation changes the right pane to Street View.
- A small `3D` treatment distinguishes the preview from the logo/count marker language.

#### Expanded state

- Lives below the company/job heading in `DesktopJobDetailPanel`.
- Uses a wider 16:9 frame that follows the sidebar width.
- Pointer drag orbits; wheel/pinch zooms within constrained bounds.
- The focusable frame supports keyboard camera controls implemented by JOAM rather than assuming canvas accessibility:
  - arrow keys rotate/orbit
  - `+` and `-` zoom
  - `Home` resets the office camera
  - Enter opens Street View
- A concise visible instruction and screen-reader description explain the controls.
- Reduced-motion mode disables animated camera transitions.

## Data flow

The selected company remains the single geographic state:

```text
marker selection ─┐
job selection ─────┼─> selected office anchor
3D preview click ──┘          │
                               ├─> Google map selection/camera
                               ├─> Street View lookup + heading
                               └─> compact or expanded 3D camera
```

Opening another job at the same company changes job content but not the office camera. Selecting a related-company job continues to use that company's single curated office anchor.

The `view=map|list` mobile URL state remains separate from the desktop `map|street-view` pane state. Street View mode does not need a shareable URL in this PoC.

## Visual direction

Extend the established JOAM system rather than importing Google-demo styling:

- Navy/teal application shell and warm paper detail rail remain.
- The Google cloud map style should stay low-saturation and dark enough for cyan marker/count accents.
- Compact 3D preview is a cropped architectural aperture, not another generic card.
- Expanded preview receives the same paper/ink framing and radius scale as the detail sidebar.
- Google controls and attribution remain legible; avoid custom chrome that imitates or obscures them.
- No salary, experience, or description UI is added merely because it appears in the lo-fi drawing.

## Loading, failure, and billing behavior

### Main Google map failure

- Results remain fully usable.
- Map pane shows a designed raw error state.
- Do not silently fall back to MapLibre or a screenshot.

### 3D preview loading

- Render a fixed-size shadcn `Skeleton` only while the dynamic package and first useful tiles load.
- Replace it with the live preview or an explicit `3D preview unavailable` state.
- Do not retry in an unbounded loop.

### Street View failure

- Preserve the selected company and detail sidebar.
- Explain that Street View coverage was not found near the office anchor.
- Offer `Return to map`.

### Cost controls

- Mount no 3D viewer on initial unfiltered load.
- Mount only one viewer after explicit company focus or job selection.
- Reuse one Street View panorama object.
- Track tile-load counts in development without transmitting analytics.
- Document Cloud quota and budget configuration in the README.
- Live Google browser smoke tests are opt-in and bounded to a single office.

## Testing strategy

### Pure and component tests

- Existing repository, URL-state, and marker-layout tests remain.
- Google map adapter tests mock the loader, projection, bounds, and panorama service.
- Verify visible-only marker rendering and arrow navigation after camera changes.
- Verify compact preview is inert but activates Street View.
- Verify expanded preview keyboard camera controls and reset.
- Verify one renderer lifecycle across compact/expanded state changes.
- Verify missing-key, no-panorama, tile-load failure, and retry behavior.
- Verify the user's marker-sizing change still yields accessible touch targets and collision-free measured bounds.

### Browser tests

Standard Playwright uses an explicit test adapter and never consumes Google quota. It verifies:

- one-column results plus Google-map surface
- marker/list selection
- Map/Street View mode state
- compact preview activation
- expanded preview placement and geometry
- focus restoration
- 320px no-overflow
- axe serious/critical clean, including map controls and preview controls

### Bounded live smoke

A separate local-only test runs only when the API key is present:

- load the Google map once
- select one known NYC company
- render one compact or expanded 3D preview
- open one Street View panorama
- confirm no API/auth errors and capture one local screenshot

It does not run in the default test suite and never prints the key.

## Dependency changes

Add:

- `@vis.gl/react-google-maps`
- `@deck.gl/react`
- `@deck.gl/core`
- `@deck.gl/geo-layers`
- `@loaders.gl/3d-tiles` as required by the deck.gl 3D Tiles path

Remove after the Google adapter is verified:

- `maplibre-gl`
- `react-map-gl`
- MapLibre CSS imports and OpenFreeMap style constants

No compatibility alias or dormant provider switch remains.

## Acceptance criteria

- The production app renders Google Maps, not MapLibre/OpenFreeMap.
- Existing logo/count markers remain individually identifiable and collision-free on desktop and mobile.
- Only settled visible markers appear in tab and arrow-key order.
- Focusing a company mounts one compact, inert 3D preview.
- Opening a desktop job detail mounts one wider, interactive 3D preview and unmounts the compact one.
- At most one Photorealistic 3D Tiles renderer exists at any time.
- Clicking either preview switches the right pane to Street View facing the selected office when coverage exists.
- Map/Street View controls are keyboard operable and return to the prior map state.
- Missing key, Google map failure, Street View no-coverage, and 3D tile failure leave the list/detail path usable.
- No Google imagery or tile response is persisted.
- Standard tests make zero Google API requests.
- A bounded live smoke confirms the configured key can load Google Map, Street View, and one Photorealistic 3D Tiles preview.
- Lint, typecheck, unit/component tests, build, accessibility, browser workflows, and responsive screenshots are green.
