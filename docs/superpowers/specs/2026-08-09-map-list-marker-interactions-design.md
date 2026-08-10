# Map/List Marker Interaction Design

**Status:** Approved in chat on 2026-08-09

## Goal

Make JOAM's grouped job list and identity-bearing map markers behave as one synchronized locator surface. Marker, stack, and job-row activation must move the map predictably, preserve the user's closer zoom, transition cleanly out of stale job details, reveal the correct company group, and render selection styling on the marker's true visible outline.

## Current root causes

1. Company marker activation calls list focus state only; it never issues a camera command.
2. Job activation issues a `pan` command whose zoom floor is the city-wide default, so it often appears not to zoom.
3. Stack activation only expands the local identity layout; it never moves the map camera.
4. Selecting a different marker does not clear `selectedJobId`, so desktop remains in the previous job-detail rail.
5. `JobList` calls document-level `scrollIntoView()` while its Radix viewport may be hidden in a React `Activity`; the focus revision can be consumed before the list is visible.
6. Company-marker rings are applied to the transparent 44px hit target rather than the visible logo/name/count surface, producing an oversized, incorrectly rounded halo.

## Requirements

- **R1:** Activating an individual company marker selects that company, returns to the standard map, centers its office, and raises zoom to an office-focus floor without zooming out from a closer user view.
- **R2:** Activating a job row, title, or details action selects its company, issues the same office camera command, and opens that job's details.
- **R3:** Activating a company marker while another job's details are open closes details without restoring focus to the stale job trigger, then reveals, expands, and scrolls the selected company's group.
- **R4:** Activating an identity-aware stack fits all member office anchors with map padding so individual markers replace the stack. Degenerate co-located bounds use the shared anchor and a stack-expansion zoom fallback.
- **R5:** Stack activation does not select, highlight, or scroll an arbitrary member company. The list changes only after an individual company marker is selected.
- **R6:** Company-group headers remain collapse/expand controls. They do not move the map.
- **R7:** List scrolling targets the owned Radix scroll viewport and executes only while the list `Activity` is visible. Re-selecting the same company must re-run expansion and scrolling through the focus revision.
- **R8:** Filter/query state, focused company state, transient highlight state, and selected job state remain distinct.
- **R9:** Standard office/stack focus resets heading and tilt to zero. The existing detail 3D command keeps its close zoom and tilt behavior.
- **R10:** The company marker retains a minimum 44px pointer/focus target, but selected, highlighted, and focus-visible outlines follow the exact inner logo/name/count silhouette.
- **R11:** Expanded stack styling follows the stack's actual visible surface. Selected/highlighted markers retain z-index priority.
- **R12:** Pointer activation does not forcibly transfer focus from the map to the list. Existing map Escape, roving-tabindex, and focus-restoration contracts remain intact.
- **R13:** Desktop, mobile, 320px, keyboard, dense-marker geometry, and axe contracts remain green.

## Established interaction pattern

Synchronized locators conventionally route list and map activation through the same selection/camera operation. Mapbox's official store-locator template sends listing clicks and map clicks through the same `flyToLocation` helper while updating one active item.[4]

Google's marker-clustering documentation defines cluster interaction as zooming until individual markers appear.[2] The official `@googlemaps/markerclusterer` default cluster-click handler calls `map.fitBounds(cluster.bounds)`.[3] JOAM should preserve its custom identity-bearing stack renderer while adopting that established bounds-based camera behavior.

Google documents `panTo`, `setZoom`, and `moveCamera` as the supported camera primitives. `fitBounds()` resets tilt and heading, which is desirable when returning from JOAM's tilted detail camera to the standard map.[1]

`scrollIntoView()` may affect ancestor scroll containers; MDN documents an explicit nearest-container option, while `Element.scrollTo()` directly controls coordinates inside a known scroll owner.[5][6] JOAM's current TypeScript DOM library does not expose the newer `container` option, and hidden `Activity` trees create a separate timing race, so the list will scroll its explicit Radix viewport after becoming visible.

Google's React Advanced Marker guidance treats custom HTML content as the marker's visual state surface and handles selected/hovered z-index separately.[7] JOAM's visual outline therefore belongs on the inner compound marker surface, not its larger transparent semantic target.

## Architecture

### 1. Semantic camera requests

Replace the overloaded `pan` request with a typed request union:

- `office`: one company ID and a revision
- `stack`: ordered member company IDs and a revision
- `zoom-3d`: one company ID and a revision

`OfficeViewActions` exposes semantic commands:

- `focusOffice(companyId)`
- `focusStack(companyIds)`
- `zoomToOffice(companyId)`
- existing Street View and standard-map actions

Every request returns the visible mode to `map`. The native `google.maps.Map` stays inside `MapCameraController`; list and marker components receive no provider object.

### 2. Central user-intent composition

`ReadyApp` composes product state and camera commands once:

- marker company activation: `selectCompanyFromMap(companyId)` then `focusOffice(companyId)`
- job activation: `selectJob(job)` then `focusOffice(job.companyId)`

`useJobSearch` owns state transitions:

- company selection clears `selectedJobId` without invoking job-trigger focus restoration, sets focused/highlighted company, and increments `companyFocusRevision`;
- job selection records the job focus return target, sets selected job, sets focused/highlighted company, and increments company focus revision;
- normal detail Back continues to clear the job and restore its originating trigger.

This avoids post-render effects that infer whether a state change came from a marker, row, URL hydration, or feed update.

### 3. Camera behavior

Constants:

- `OFFICE_FOCUS_ZOOM = 14`
- `STACK_EXPANSION_ZOOM = 13` (above the current `LOW_ZOOM_THRESHOLD = 12.5`)
- existing `DETAIL_MAP_ZOOM = 17`

Office request:

1. resolve the company from the current groups;
2. calculate its office center;
3. compute `targetZoom = max(currentZoom, OFFICE_FOCUS_ZOOM)`;
4. reset heading/tilt to zero;
5. use `panTo(center)` for normal motion and set the floor only when needed;
6. use one immediate `moveCamera({ center, zoom, heading: 0, tilt: 0 })` under reduced motion.

Stack request:

1. resolve every current member group;
2. build a `LatLngBounds` from their office anchors;
3. reset standard-map heading/tilt;
4. for distinct bounds under normal motion, call `fitBounds(bounds, padding)` and ensure the settled zoom is at least `STACK_EXPANSION_ZOOM`;
5. under reduced motion, immediately `moveCamera` to the bounds center at `max(currentZoom, STACK_EXPANSION_ZOOM)` rather than invoking animated bounds fitting;
6. for degenerate bounds, center the shared anchor and raise zoom to at least `STACK_EXPANSION_ZOOM`;
7. never select a member company as a side effect.

The deterministic test adapter mirrors request kind, target IDs, and zoom-floor behavior without Google network access.

### 4. Stack activation

`StackControl` combines two stack-specific actions:

- request stack camera focus using the node's ordered `memberIds`;
- retain local expansion immediately so feedback does not wait for the camera's next idle event.

Once the map crosses the low-zoom threshold, existing settled-layout logic removes stack mode and renders individual company markers. Escape/focus restoration remains attached to the identity node model.

### 5. Reliable owned-viewport scrolling

`ScrollArea` accepts an optional viewport ref. `JobList` receives `active`, which means its `Activity` is visible and measurable.

On a new `(selectedCompanyId, companyFocusRevision)` request:

1. if the list is hidden or the group is unavailable, leave the request pending;
2. remove the company from `collapsedCompanyIds`;
3. wait one animation frame for the expanded group and sticky header to lay out;
4. calculate `targetTop = viewport.scrollTop + targetRect.top - viewportRect.top - topPadding`;
5. call `viewport.scrollTo({ top: max(0, targetTop), behavior })`, using `instant`/`auto` for reduced motion and `smooth` otherwise;
6. mark that exact focus revision handled only after issuing the owned scroll.

Desktop passes `active={!detailOpen}`. Mobile passes `active={view === 'list'}`. A marker selected on the mobile map therefore remains pending until **View jobs** reveals the list.

### 6. Marker visual geometry

`CompanyMarker` keeps the outer button as a transparent `min-h-11 min-w-11` interaction target. A nested `data-marker-surface` wrapper contains the logo, optional selected name, and count segment.

- selected state: persistent primary outline/ring on the inner wrapper;
- highlighted state: lower-emphasis outline on the inner wrapper;
- focus-visible state: keyboard focus ring on the inner wrapper;
- outer button owns pointer/focus semantics and transform only;
- the wrapper's rounded rectangle expands with the selected company label, so the outline always matches the actual compound silhouette.

`CompanyStackMarker` applies expanded/focus styling to its existing visible grid surface, not a separate larger halo.

## Focus and accessibility

- Company markers remain real buttons with `aria-pressed` and complete accessible names.
- Stack markers remain real buttons with `aria-expanded` and names enumerating every member.
- Marker pointer/keyboard activation keeps focus on the marker while the list scrolls; no cross-surface focus theft.
- Marker Escape still clears focused company, collapses an expanded stack where applicable, and restores deterministic map focus.
- Normal job-detail Back still restores the originating job trigger.
- Marker-driven detail closure deliberately suppresses stale job-trigger restoration.
- Reduced-motion preferences apply to both camera and list-scroll behavior.

## Error and edge behavior

- A camera request whose target is absent from the current groups does nothing and remains eligible to run if progressive feed data later supplies the group.
- A stack request with no resolved members does nothing.
- A stack request with one surviving member behaves as an office focus without selecting that company.
- Camera movement never changes query/filter state.
- Camera movement does not infer that every posting belongs to the exact mapped office.
- No new Google product, response persistence, or API request is introduced; this is local camera and interaction state only.

## Testing

### Unit/component

- `office-view-context.test.tsx`
  - revisioned office and stack requests;
  - repeated same-target requests receive new revisions;
  - every camera request returns mode to standard map.
- new `map-camera-controller.test.tsx`
  - office floor zooms in from city view;
  - closer user zoom is preserved;
  - heading/tilt reset;
  - reduced-motion immediate camera;
  - stack uses member bounds and padding;
  - co-located stack uses fallback center/zoom;
  - missing progressive target is not marked handled prematurely.
- `App.test.tsx`
  - job activation sets selected company and camera target;
  - marker activation closes another company's details without restoring stale job focus;
  - marker activation increments list focus revision.
- `job-list.test.tsx`
  - hidden list does not consume the request;
  - becoming active expands and scrolls the owned viewport;
  - same-company new revision scrolls again;
  - document-level `scrollIntoView` is not used.
- `job-map.test.tsx`
  - stack click emits ordered member IDs and results in individual markers in the test adapter;
  - company marker click emits office selection/camera path;
  - existing Escape and visible-only keyboard order remain green.
- `company-marker.test.tsx` and `company-stack-marker.test.tsx`
  - state outline is on the actual visual surface;
  - outer hit target remains at least 44px;
  - selected label remains inside the outlined surface.

### Browser

- desktop marker click centers/zooms, reveals the selected company group, and scrolls the owned rail;
- marker click while job detail is open returns to results and scrolls the new company group;
- job-row click centers/zooms and opens details;
- stack click changes camera and resolves to individual identity markers;
- mobile marker → drawer → **View jobs** reveals and scrolls the company group;
- selected marker surface outline matches its rendered bounding rectangle and does not use the larger hit-target rectangle;
- dense marker overlap, minimum desktop rail, 320px overflow, focus restoration, and axe suites remain green.

## Scope boundaries

- No anonymous numeric clusters.
- No filtering to a single company as a side effect of marker selection.
- No change to company-header collapse semantics.
- No routing, commute, geocoding, new provider, or persisted map state.
- No visual redesign beyond correcting selected/highlight/focus geometry on markers and stacks.
- No changes to job/office truth claims.

## Sources

[1] https://www.gstatic.com/googlemapsplatform-agent-skills/maps-javascript-api-javascript/references/control-zoom-and-pan-map-camera.md — Google Maps JavaScript API: Control Map Camera
[2] https://developers.google.com/maps/documentation/javascript/marker-clustering — Google Maps JavaScript API: Marker Clustering
[3] https://github.com/googlemaps/js-markerclusterer/blob/main/src/markerclusterer.ts — Google MarkerClusterer default cluster click handler
[4] https://github.com/mapbox/StoreLocatorTemplate/blob/main/tileset/js/app.js — Mapbox Store Locator Template
[5] https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollIntoView — MDN Element.scrollIntoView
[6] https://developer.mozilla.org/en-US/docs/Web/API/Element/scrollTo — MDN Element.scrollTo
[7] https://www.gstatic.com/googlemapsplatform-agent-skills/gmp-framework-react/references/example_advanced.md — React Google Maps Advanced Marker Interaction
