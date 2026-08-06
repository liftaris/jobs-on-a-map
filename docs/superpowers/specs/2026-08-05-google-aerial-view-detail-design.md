# Google Aerial View Detail Preview Design

**Date:** 2026-08-05
**Status:** Approved by direct implementation request
**Repository:** `/home/kaio/Dev/job-on-a-map`

## Goal

Replace the desktop job-detail rail's expanded interactive Photorealistic 3D Tiles preview with a Google Aerial View API video for the selected company's curated office address.

The focused-company header keeps its existing compact Photorealistic 3D Tiles preview and Street View activation. The Aerial View experiment is limited to the wider 16:9 media seam in `DesktopJobDetailPanel`, matching the original request to try Aerial View where the expanded 3D preview currently lives.

## Locked decisions

- Aerial View replaces only the expanded desktop detail preview.
- The focused-company compact 3D tile preview remains.
- There is no Photorealistic 3D Tiles fallback in the detail rail.
- Missing, processing, failed, malformed, and request-error states render explicit local status surfaces in the same 16:9 slot.
- JOAM never calls `renderVideo`; video generation remains outside normal browsing and outside this PoC.
- JOAM calls `lookupVideo` only when the expanded detail preview mounts.
- Media URLs are short-lived and are never stored in source data, local storage, caches, screenshots, or other persistent application state.
- The existing Google browser API key is reused through the `X-Goog-Api-Key` request header. It is not appended to request URLs or rendered into errors.
- The office address is a curated geographic anchor, not evidence that the selected posting is assigned to that building.
- Mobile details remain unchanged in this slice; they currently do not contain the expanded media seam.

## API lifecycle

`AerialViewPreview` starts one request for the selected office address when mounted:

```text
DesktopJobDetailPanel mounts
  -> lookupVideo(address) with X-Goog-Api-Key
     -> ACTIVE: render returned landscape MP4 and optional IMAGE poster
     -> PROCESSING: render processing status
     -> FAILED: render failed status
     -> 404: render unavailable status
     -> malformed/error: render local raw error and bounded Retry action
```

The client uses:

```text
GET https://aerialview.googleapis.com/v1/videos:lookupVideo?address=<postal-address>
X-Goog-Api-Key: <configured browser key>
```

The browser preflight permits `GET` and `X-Goog-Api-Key`. The implementation prefers `MP4_HIGH.landscapeUri`, then `MP4_MEDIUM`, then `MP4_LOW`. `IMAGE.landscapeUri` is used only as the native video poster. HLS and DASH are not introduced because the returned MP4 variants are directly supported by the native player and require no streaming dependency.

Each mount creates a fresh lookup because Google documents returned media URIs as short-lived and says they should be requested for each displayed view. An `AbortController` cancels stale requests on unmount or company change. The client does not cache response bodies or URLs.

## Component boundaries

### `aerial-view-client.ts`

A framework-free client that:

- accepts address, API key, and `AbortSignal`;
- keeps the key in the request header;
- parses the documented `ACTIVE`, `PROCESSING`, and `FAILED` states;
- maps 404 to `unavailable`;
- selects a landscape MP4 and optional poster;
- returns a discriminated result;
- throws actionable provider errors without exposing credentials.

### `aerial-view-preview.tsx`

A React boundary that:

- reads the existing Google runtime state;
- issues one lookup per mounted office/retry attempt;
- renders loading, active, processing, unavailable, failed, configuration-error, and request-error states;
- owns no persistent cache;
- exposes `data-aerial-view-root` for lifecycle and browser assertions;
- uses a deterministic zero-network placeholder in explicit Google test mode.

### Photorealistic compact preview

`PhotorealisticBuildingPreview` becomes compact-only. Its obsolete `variant="expanded"` branch, interactive orbit/zoom/reset code, expanded help text, and expanded renderer tests are removed rather than retained as dead pre-release compatibility behavior.

The compact preview keeps:

- one lazy deck.gl renderer after company focus;
- fixed camera and non-interactive canvas;
- live attribution;
- Street View activation;
- local tile/configuration errors.

## Media and accessibility

The active state renders a native 16:9 `<video>` with:

- `controls`;
- `playsInline`;
- `preload="metadata"`;
- the returned landscape image as `poster` when present;
- a concise accessible label identifying it as a Google Aerial View of the curated office address.

The video fills the media slot without an app-owned caption or attribution row. It autoplays muted and inline while retaining native controls. Muting is required for reliable browser autoplay, including mobile browsers. Playback does not loop; users can pause or replay it with the native keyboard and assistive-technology controls.

Loading and non-active states retain the same 16:9 geometry, use an announced status or alert, and leave the rest of the job detail rail fully usable. Request errors offer one explicit Retry button. Processing, unavailable, and provider-declared failed states do not poll or retry automatically.

## Runtime configuration

No new environment variable is added. `VITE_GOOGLE_MAPS_API_KEY` remains the validated browser key. The Google Cloud project must enable Aerial View API in addition to the APIs already used by the branch.

The existing key, Map ID, and explicit test-mode contract remain unchanged. Standard Vitest and Playwright paths use `VITE_GOOGLE_MAPS_TEST_MODE=1` and therefore make zero Aerial View requests.

## Data and privacy

- Request only `company.office.address` when the detail preview mounts.
- Do not infer a posting-to-office assignment from the returned imagery.
- Do not persist video IDs in this implementation because the direct address lookup is already bounded to explicit detail views and no curation workflow exists yet.
- Do not persist, download, proxy, or screenshot Aerial View media.
- Do not print API keys or signed media URLs in tests, logs, errors, or reports.

## Failure behavior

- **Configuration error:** show the existing actionable Google runtime error locally.
- **404:** show `Aerial View unavailable for this office address.`
- **PROCESSING:** show `Aerial View is still processing for this office address.`
- **FAILED:** show `Aerial View could not be generated for this office address.`
- **ACTIVE without supported landscape MP4:** treat as malformed provider data and show the raw local error with Retry.
- **Network/provider error:** show the normalized provider message and Retry.
- **Abort:** produce no stale state update and no user-facing error.

No failure state mounts the old expanded 3D renderer.

## Testing strategy

### Client tests

- Sends the address as a URL parameter and the key only in `X-Goog-Api-Key`.
- Parses ACTIVE and chooses high, medium, then low MP4 quality.
- Preserves the optional image poster.
- Maps PROCESSING, FAILED, and 404 to explicit results.
- Rejects malformed ACTIVE responses and surfaces provider error messages.
- Does not expose the key in thrown errors.

### Component tests

- Loading becomes an accessible active native video.
- Processing, unavailable, failed, configuration-error, and request-error surfaces preserve 16:9 geometry.
- Retry performs one new lookup.
- Unmount aborts the current lookup.
- Explicit Google test mode renders a deterministic zero-network preview.
- Exactly one compact 3D root exists in focused results; opening details replaces it with one Aerial View root and zero expanded 3D roots.

### Browser and live tests

Standard Playwright verifies placement, lifecycle, focus restoration, 320px overflow, and axe without live provider calls. The opt-in Google live smoke verifies one selected office Aerial View lookup and, when ACTIVE media exists, a native video with a usable media URL. The live suite must accept unavailable/processing as valid provider states for a curated address and must never capture Google Aerial media in screenshots.

## Documentation and dependency changes

- Update the product/runtime documentation to distinguish compact Photorealistic 3D Tiles from expanded Aerial View video.
- Add no runtime dependency; the browser fetch API and native video element are sufficient.
- Keep deck.gl and loaders.gl because the focused-company compact preview still uses Photorealistic 3D Tiles.

## Acceptance criteria

- Desktop job details show an Aerial View API surface where the expanded 3D Tiles preview previously appeared.
- ACTIVE results render a controlled native landscape video and optional provider poster.
- Processing, failed, unavailable, malformed, and network states remain local and never mount a 3D fallback.
- The compact focused-company 3D Tiles preview still opens Street View.
- Only the compact path contains Photorealistic 3D Tiles code; no dead expanded variant remains.
- Requests keep the API key out of URLs and abort on unmount.
- No signed media URI is persisted or committed.
- Standard tests issue zero Google/Aerial network requests.
- Unit, component, browser, accessibility, lint, typecheck, and build gates pass.
