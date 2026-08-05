# Google Maps and Photorealistic Building Preview Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Replace MapLibre with Google Maps, add selected-office Street View, and render one raw Photorealistic 3D Tiles building preview in compact or expanded desktop state.

**Architecture:** `@vis.gl/react-google-maps` owns the persistent Google map and managed Street View panorama. A projection-only Google `OverlayView` feeds the existing pure marker layout algorithm so company identity markers remain collision-free and keyboard-operable. A lazy deck.gl `Tile3DLayer` component renders Google's raw Photorealistic 3D Tiles in mutually exclusive compact and expanded states.

**Tech Stack:** React 19, TypeScript 6, Vite 8, Google Maps JavaScript API, `@vis.gl/react-google-maps` 1.9, deck.gl 9.3, loaders.gl 4.4, shadcn/ui, Vitest, Playwright, axe.

**Design:** `docs/superpowers/specs/2026-08-05-google-maps-photorealistic-preview-design.md`

---

## Task 1: Preserve the user marker edit and create an implementation branch

**Objective:** Isolate the Google migration without losing the existing uncommitted marker-sizing work.

**Files:**
- Preserve: `src/components/map/company-marker.tsx`

**Step 1: Record the dirty state**

Run:

```bash
git status --short --branch
git diff -- src/components/map/company-marker.tsx
```

Expected: only the user marker-sizing edit is dirty.

**Step 2: Stash that exact edit with an owned name**

```bash
git stash push -m "joam: compact marker styling before Google map migration" -- src/components/map/company-marker.tsx
```

Expected: working tree clean; named stash is `stash@{0}`.

**Step 3: Create the branch**

```bash
git switch -c feat/google-maps-3d-preview
```

**Step 4: Verify stash ownership and reapply**

```bash
git stash list --format='%gd %s' | sed -n '1p'
git stash pop stash@{0}
```

Expected: first line contains `joam: compact marker styling before Google map migration`; marker edit is restored.

**Step 5: Do not commit yet**

The marker edit will be normalized and committed with the Google marker adapter so it is not published as an unexplained standalone change.

---

## Task 2: Add Google/deck dependencies and runtime configuration

**Objective:** Establish key-safe runtime configuration and test-mode contracts before rendering external services.

**Files:**
- Modify: `package.json`
- Modify: `bun.lock`
- Create: `src/lib/google-maps-config.ts`
- Create: `src/lib/google-maps-config.test.ts`
- Create: `src/vite-env.d.ts`
- Create: `.env.example`

**Step 1: Write the failing configuration tests**

Create tests covering:

```ts
expect(readGoogleMapsConfig({
  VITE_GOOGLE_MAPS_API_KEY: 'key',
  VITE_GOOGLE_MAPS_ID: 'map-id',
})).toEqual({ apiKey: 'key', mapId: 'map-id', testMode: false })

expect(() => readGoogleMapsConfig({})).toThrow('VITE_GOOGLE_MAPS_API_KEY')

expect(readGoogleMapsConfig({ VITE_GOOGLE_MAPS_TEST_MODE: '1' }).testMode).toBe(true)
```

**Step 2: Verify failure**

```bash
bunx vitest run src/lib/google-maps-config.test.ts
```

Expected: FAIL because the module does not exist.

**Step 3: Install exact current packages**

```bash
bun add @vis.gl/react-google-maps@1.9.0 \
  @deck.gl/react@9.3.7 @deck.gl/core@9.3.7 @deck.gl/geo-layers@9.3.7 \
  @loaders.gl/3d-tiles@4.4.4
```

**Step 4: Implement configuration**

```ts
export type GoogleMapsRuntimeConfig = {
  apiKey?: string
  mapId?: string
  testMode: boolean
}

export function readGoogleMapsConfig(
  env: Record<string, string | boolean | undefined>,
): GoogleMapsRuntimeConfig {
  const testMode = env.VITE_GOOGLE_MAPS_TEST_MODE === '1'
  if (!testMode && !env.VITE_GOOGLE_MAPS_API_KEY) {
    throw new Error('VITE_GOOGLE_MAPS_API_KEY is required to load Google Maps.')
  }
  return {
    apiKey: typeof env.VITE_GOOGLE_MAPS_API_KEY === 'string'
      ? env.VITE_GOOGLE_MAPS_API_KEY
      : undefined,
    mapId: typeof env.VITE_GOOGLE_MAPS_ID === 'string'
      ? env.VITE_GOOGLE_MAPS_ID
      : undefined,
    testMode,
  }
}
```

Export a single `googleMapsConfig` created from `import.meta.env`. Declare the three Vite variables in `src/vite-env.d.ts`. Add only blank names to `.env.example`; never copy `.env.local` values.

**Step 5: Verify**

```bash
bunx vitest run src/lib/google-maps-config.test.ts
bun run typecheck
```

Expected: PASS.

**Step 6: Commit**

```bash
git add package.json bun.lock src/lib/google-maps-config.ts \
  src/lib/google-maps-config.test.ts src/vite-env.d.ts .env.example
git commit -m "feat: configure Google map and 3D runtimes"
```

---

## Task 3: Introduce the Google provider and deterministic test adapter

**Objective:** Make Google Maps the production provider while ensuring standard tests issue zero Google requests.

**Files:**
- Create: `src/components/map/google-maps-provider.tsx`
- Create: `src/components/map/map-runtime-context.tsx`
- Create: `src/components/map/map-runtime-context.test.tsx`
- Modify: `src/main.tsx`
- Modify: `playwright.config.ts`

**Step 1: Write failing provider tests**

Test that:

- configured runtime renders `APIProvider`
- test mode renders children without loading Google
- missing production key renders the local error boundary instead of crashing the list

Mock `@vis.gl/react-google-maps` and assert the key/map ID are not exposed in rendered text.

**Step 2: Verify failure**

```bash
bunx vitest run src/components/map/map-runtime-context.test.tsx
```

**Step 3: Implement provider boundary**

Use a small context exposing `{ testMode }`. In production/development, wrap the app with `APIProvider` and load the `geometry` library needed for Street View heading. In explicit test mode, render a deterministic local map adapter.

**Step 4: Make Playwright explicitly test-only**

Change the server command to:

```ts
command: 'VITE_GOOGLE_MAPS_TEST_MODE=1 /home/kaio/.bun/bin/bun run dev -- --host 127.0.0.1 --port 4173 --strictPort'
```

Do not use `reuseExistingServer`.

**Step 5: Verify**

```bash
bunx vitest run src/components/map/map-runtime-context.test.tsx
bun run typecheck
```

**Step 6: Commit**

```bash
git add src/main.tsx src/components/map/google-maps-provider.tsx \
  src/components/map/map-runtime-context.tsx \
  src/components/map/map-runtime-context.test.tsx playwright.config.ts
git commit -m "feat: add Google Maps runtime boundary"
```

---

## Task 4: Port the map surface and marker projection to Google

**Objective:** Replace MapLibre rendering without losing marker identity, packing, visibility, or keyboard behavior.

**Files:**
- Create: `src/components/map/google-projection-overlay.ts`
- Create: `src/components/map/google-projection-overlay.test.ts`
- Rewrite: `src/components/map/job-map.tsx`
- Modify: `src/components/map/company-marker.tsx`
- Rewrite: `src/components/map/job-map.test.tsx`
- Modify: `src/components/map/company-marker.test.tsx`

**Step 1: Write projection and marker regressions**

Cover:

- projected points use `OverlayView.getProjection().fromLatLngToDivPixel`
- only points inside settled viewport are laid out/rendered
- exact co-tenants get deterministic distinct offsets
- arrow navigation excludes clipped markers
- marker focus moves when camera changes hide the focused marker
- compact user marker styling retains at least a 44px invisible button target even when its visual logo tile is 28px

**Step 2: Verify failure**

```bash
bunx vitest run src/components/map/google-projection-overlay.test.ts \
  src/components/map/job-map.test.tsx src/components/map/company-marker.test.tsx
```

**Step 3: Implement the projection bridge**

Create a minimal `OverlayView` with no display DOM. It owns:

```ts
project(position: google.maps.LatLngLiteral): { x: number; y: number } | undefined
```

Attach it once to the current Google map and detach on unmount.

**Step 4: Rewrite `JobMap` around Google components**

Use:

- `Map` from `@vis.gl/react-google-maps`
- `AdvancedMarker` for each company
- `useMap()` for camera, bounds, idle events, and Street View
- current `layoutMarkers()` for pixel offsets
- current `CompanyMarker` for accessible controls

The child marker wrapper receives the deterministic CSS translation. Do not use Google collision behavior to hide companies.

**Step 5: Normalize the user marker edit**

Keep the compact 28px visual logo/count treatment, but restore:

- valid `cn()` formatting
- focus styles on the actual button, not an inner non-focusable span
- 44px hit target via padding or transparent button box
- semantic theme colors instead of raw black/white where tokens already exist

Update layout rectangle constants from actual rendered geometry.

**Step 6: Implement the test adapter surface**

In test mode, render a deterministic map shell with the same marker buttons and offsets, without importing or contacting Google.

**Step 7: Verify**

```bash
bunx vitest run src/lib/marker-layout.test.ts src/components/map --reporter=dot
bun run typecheck
bun run lint
```

**Step 8: Commit**

```bash
git add src/components/map src/lib/marker-layout.ts src/lib/marker-layout.test.ts
git commit -m "feat: migrate job map to Google Maps"
```

---

## Task 5: Add right-pane Map and Street View modes

**Objective:** Reuse one Google panorama and switch the right pane to a view facing the selected office.

**Files:**
- Create: `src/components/map/office-view-pane.tsx`
- Create: `src/components/map/office-view-pane.test.tsx`
- Create: `src/components/map/use-office-street-view.ts`
- Create: `src/components/map/use-office-street-view.test.ts`
- Modify: `src/components/layout/desktop-workspace.tsx`
- Modify: `src/components/layout/mobile-workspace.tsx`
- Modify: `src/App.tsx`

**Step 1: Write failing state and service tests**

Test:

- Street View control disabled without selected company
- selecting a company enables it
- `getPanorama` uses the office anchor and bounded radius
- POV heading points from panorama coordinates toward office coordinates
- the same panorama object is reused across company changes
- no coverage renders raw local message and return-to-map action
- clicking either preview will call `openStreetView(companyId)`

**Step 2: Verify failure**

```bash
bunx vitest run src/components/map/office-view-pane.test.tsx \
  src/components/map/use-office-street-view.test.ts
```

**Step 3: Implement Street View lifecycle**

Use `map.getStreetView()` once. Resolve panorama with `StreetViewService.getPanorama`, then use `google.maps.geometry.spherical.computeHeading` to face the office. Toggle visibility instead of reconstructing the map.

**Step 4: Compose the pane**

`OfficeViewPane` owns `'map' | 'street-view'` and renders a shadcn `ToggleGroup`. Preserve the selected company and map camera when switching modes.

**Step 5: Wire desktop and mobile**

Desktop supports preview-driven Street View. Mobile gets the Google map migration and Map/Street View control, but no raw 3D preview.

**Step 6: Verify**

```bash
bunx vitest run src/components/map/office-view-pane.test.tsx \
  src/components/map/use-office-street-view.test.ts
bun run typecheck
```

**Step 7: Commit**

```bash
git add src/App.tsx src/components/layout src/components/map/office-view-pane.tsx \
  src/components/map/office-view-pane.test.tsx \
  src/components/map/use-office-street-view.ts \
  src/components/map/use-office-street-view.test.ts
git commit -m "feat: add office Street View mode"
```

---

## Task 6: Build the lazy Photorealistic 3D Tiles renderer

**Objective:** Render one bounded Google 3D Tiles view with compact and expanded interaction contracts.

**Files:**
- Create: `src/components/three-d/photorealistic-building-preview.tsx`
- Create: `src/components/three-d/photorealistic-building-preview.test.tsx`
- Create: `src/components/three-d/deck-building-view.tsx`
- Create: `src/components/three-d/building-camera.ts`
- Create: `src/components/three-d/building-camera.test.ts`
- Add: `src/components/ui/skeleton.tsx` through shadcn CLI

**Step 1: Add the shadcn primitive correctly**

```bash
bunx --bun shadcn@latest docs skeleton
bunx --bun shadcn@latest add skeleton --yes
```

Review the generated file before use.

**Step 2: Write camera and lifecycle tests**

Cover:

- deterministic initial camera from office coordinates
- compact mode has no controller
- expanded mode enables pointer controller
- arrow keys orbit, `+`/`-` zoom, `Home` resets, Enter opens Street View
- reduced motion performs immediate camera changes
- renderer count never exceeds one across compact/expanded transitions
- unmount aborts/disposes tile loading
- error state stops retrying

Mock the dynamically imported deck module; standard tests must not fetch Google tiles.

**Step 3: Verify failure**

```bash
bunx vitest run src/components/three-d --reporter=dot
```

**Step 4: Implement camera utilities**

Use a controlled view state:

```ts
type BuildingViewState = {
  longitude: number
  latitude: number
  zoom: number
  pitch: number
  bearing: number
}
```

Clamp zoom, pitch, and bearing. Return pure state transitions for all keyboard controls.

**Step 5: Implement the lazy deck renderer**

`PhotorealisticBuildingPreview` owns loading/error/UI. `deck-building-view.tsx` imports deck modules and creates one `Tile3DLayer` rooted at:

```text
https://tile.googleapis.com/v1/3dtiles/root.json
```

Pass the browser key only through `loadOptions.fetch.headers['X-GOOG-API-KEY']`. Never expose the key in URLs, UI, errors, logs, or artifacts. Cap device pixel ratio. Read and display the tileset's current Google copyright attribution rather than hardcoding it.

**Step 6: Verify**

```bash
bunx vitest run src/components/three-d --reporter=dot
bun run typecheck
bun run lint
```

**Step 7: Commit**

```bash
git add src/components/three-d src/components/ui/skeleton.tsx
git commit -m "feat: render Photorealistic 3D building previews"
```

---

## Task 7: Integrate compact and expanded preview states

**Objective:** Place the mutually exclusive preview component into the focused-company and desktop-detail surfaces.

**Files:**
- Modify: `src/components/jobs/company-focus-banner.tsx`
- Modify: `src/components/jobs/desktop-job-detail-panel.tsx`
- Modify: `src/components/jobs/job-list.tsx`
- Modify: `src/components/layout/desktop-workspace.tsx`
- Modify: `src/App.tsx`
- Modify: `src/components/jobs/jobs.test.tsx`
- Modify: `src/App.test.tsx`

**Step 1: Write failing integration tests**

Test:

- focused company banner shows compact preview
- compact preview is an accessible button and has no camera interaction
- compact activation selects company and opens Street View
- opening a job removes compact preview and mounts expanded preview
- expanded preview appears beneath the company/job heading
- related job selection reuses the same office camera
- back to results restores compact preview and focus
- mobile never mounts raw 3D renderer

**Step 2: Verify failure**

```bash
bunx vitest run src/components/jobs/jobs.test.tsx src/App.test.tsx
```

**Step 3: Integrate compact state**

Extend `CompanyFocusBanner` with:

```ts
onOpenStreetView: (companyId: string) => void
```

Compose the preview beside company identity without making the whole alert interactive.

**Step 4: Integrate expanded state**

Insert expanded preview immediately after the detail header, before posting metadata. Keep its 16:9 rendered surface inside the sidebar's scroll area.

**Step 5: Verify**

```bash
bunx vitest run src/components/jobs/jobs.test.tsx src/App.test.tsx
bun run typecheck
```

**Step 6: Commit**

```bash
git add src/App.tsx src/components/jobs src/components/layout/desktop-workspace.tsx
git commit -m "feat: connect 3D previews to company details"
```

---

## Task 8: Replace browser workflows and accessibility coverage

**Objective:** Prove the Google/test adapters preserve every existing workflow and the new 3D/Street View seam.

**Files:**
- Modify: `e2e/job-map.spec.ts`
- Modify: `e2e/accessibility.spec.ts`
- Modify: `playwright.config.ts`
- Create: `e2e/google-live.spec.ts`
- Create: `playwright.google-live.config.ts`

**Step 1: Update standard E2E expectations**

Keep all existing assertions for:

- 20 visible identity markers
- dense-marker rectangle separation
- search and company focus
- one-column cards
- expanded detail sidebar
- related listing selection
- focus restoration
- mobile list/map flow
- 320px no horizontal overflow

Add:

- standard suite confirms test adapter, not Google network, is active
- compact preview click changes right-pane mode
- expanded preview 16:9 geometry
- keyboard camera controls
- Map/Street View return flow
- no serious/critical axe violations on map and preview controls

**Step 2: Verify standard suite without credentials**

```bash
VITE_GOOGLE_MAPS_API_KEY= VITE_GOOGLE_MAP_ID= bun run test:e2e
```

Expected: all standard tests pass through explicit test mode with zero Google requests.

**Step 3: Add opt-in live smoke**

The live config must:

- require `.env.local` keys
- run serially
- use one desktop project
- execute only `e2e/google-live.spec.ts`
- load one company, one 3D preview, and one panorama
- assert absence of authentication/API errors
- save screenshots locally under `artifacts/google-live/`
- never print key values

Add script:

```json
"test:google-live": "playwright test -c playwright.google-live.config.ts"
```

**Step 4: Run the bounded live smoke once**

```bash
bun run test:google-live
```

Expected: one Google map, one selected-company 3D preview, and one Street View panorama render successfully.

**Step 5: Commit**

```bash
git add e2e playwright.config.ts playwright.google-live.config.ts package.json bun.lock
git commit -m "test: cover Google map and 3D office flows"
```

---

## Task 9: Remove MapLibre and close documentation drift

**Objective:** Finish the pre-release provider replacement with no dormant compatibility surface.

**Files:**
- Modify: `package.json`
- Modify: `bun.lock`
- Modify: `README.md`
- Modify: `docs/data-sources.md`
- Modify: `docs/superpowers/specs/2026-08-02-job-on-a-map-design.md`
- Delete/replace: MapLibre-specific imports, constants, and tests under `src/components/map/`

**Step 1: Remove dependencies**

```bash
bun remove maplibre-gl react-map-gl
```

**Step 2: Search for provider fossils**

```bash
# Use repository search tools rather than shell grep.
```

Search source/docs for:

- `maplibre`
- `react-map-gl`
- `OpenFreeMap`
- `tiles.openfreemap.org`
- stale `MapLibre` screenshots/copy

No compatibility provider switch remains.

**Step 3: Update docs**

Document:

- Google API prerequisites without key values
- test adapter versus opt-in live smoke
- Map Tiles quotas/budget alerts
- Street View office-anchor caveat
- no caching/persistence of Google imagery
- standard commands and live smoke command

**Step 4: Verify clean install surface**

```bash
bun install --frozen-lockfile
bun run typecheck
bun run lint
bun run test:run
bun run build
```

**Step 5: Commit**

```bash
git add -A
git commit -m "chore: complete Google map provider migration"
```

---

## Task 10: Final browser, visual, cost-safety, and repository verification

**Objective:** Deliver a working Google/3D feature backed by fresh local and live evidence.

**Files:**
- Update only if verification identifies a real defect.

**Step 1: Standard verification**

```bash
bun run lint
bun run typecheck
bun run test:run -- --reporter=dot
bun run build
bun run test:e2e
```

**Step 2: Live verification**

```bash
bun run test:google-live
```

Confirm only one 3D preview renderer is present and no repeated tile/panorama construction occurs on ordinary React rerenders.

**Step 3: Visual review**

Review fresh screenshots for:

- Google light map fitting the default shadcn Slate tokens
- compact 3D aperture beside focused company identity
- expanded 16:9 3D preview under detail header
- visible Google attribution
- Street View right-pane composition
- marker overlap/clipping on desktop and mobile
- 320px list stability

Fix one visual pass only if a concrete defect exists.

**Step 4: Security and billing checks**

- `.env.local` remains ignored.
- repository search finds no key value.
- logs/reports/screenshots contain no key.
- standard Playwright issued no Google requests.
- live suite remains separate and serial.
- README documents quotas and budget alerts.

**Step 5: Final git verification**

```bash
git diff --check
git status --short --branch
git log --oneline -12
```

Expected: clean worktree on `feat/google-maps-3d-preview`, with small tested commits and no push.
