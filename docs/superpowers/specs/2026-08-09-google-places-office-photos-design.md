# Google Places Office Photos Design

**Date:** 2026-08-09
**Status:** Approved
**Repository:** `/home/kaio/Dev/job-on-a-map`

## Goal

Add runtime Google Places photos beside the selected office's Google Aerial View in expanded job details. Desktop uses an equal two-column media row. Below the desktop breakpoint, the Places carousel appears directly below Aerial View in the mobile job-detail sheet.

The imagery supplements the curated office anchor. It does not establish that a posting is assigned to the pictured office, that every photo depicts the employer, or that a building-level fallback depicts an employer-controlled space.

## Locked decisions

- Use the modern browser Places Library through the existing Google Maps JavaScript runtime and browser-restricted API key.
- Enable Places API (New) on the same Google Cloud project.
- Search for the company at the curated address first, then fall back to the curated building address.
- Reject Place candidates outside a bounded distance from the curated office coordinates.
- Show the selected Place's complete returned photo collection, up to Google's limit of ten.
- Desktop at `min-width: 1024px` uses equal Aerial View and Places columns.
- Below 1024px, Places photos appear below Aerial View in the mobile detail sheet.
- Use explicit Previous and Next controls, a compact position indicator, no autoplay, no wrapping, and no lightbox.
- Render all required Google author attribution. Contributor names link to provider-supplied profile URIs when available.
- Do not persist Place IDs, photo URLs, attribution payloads, or imagery.
- The initial verification pass is intentionally narrow so the rendered feature can be inspected before its broader regression contract is locked.

## Provider integration

Google's Maps JavaScript Place Photos documentation, current on 2026-08-07, exposes Place photos through the modern Places library. `Photo.getURI()` returns a resized image URI, `Photo.authorAttributions` contains mandatory display attribution, and one Place supplies up to ten photos. Text Search (New) uses `Place.searchByText()` and requires Places API (New).

JOAM will not add a Worker proxy. The current browser key is already public by design and restricted by HTTP referrer and allowed Google APIs. A proxy would add a secret, endpoint, network hop, and photo-delivery problem without improving Place matching. The browser SDK also provides typed Photo and attribution objects directly.

The Places library loads only after an expanded detail view with an exact office anchor mounts. List, map-only, and collapsed states do not load it.

## Lookup contract

A framework-free lookup client accepts:

- company identity;
- exact office address;
- curated latitude and longitude;
- the loaded Places library.

It performs this bounded flow:

1. Call `Place.searchByText()` with `"<company name>, <office address>"`.
2. Bias the search to the curated office coordinates.
3. Request only place ID, display name, formatted address, location, and photos.
4. Select the first result with photos whose returned location is within the fixed proximity threshold.
5. If no eligible company result exists, call Text Search again with the office address alone.
6. Apply the same proximity and photo requirements to the address result.
7. Return `unavailable` if neither search produces an eligible Place.
8. Otherwise normalize every returned photo, up to ten, in provider order.

Each normalized photo contains only runtime display data:

- a bounded `getURI()` image URI suitable for the media slot;
- source width and height where useful for alt text or sizing;
- author display names and optional profile URIs;
- the matched Place display name and whether the result came from the company or address query.

The query tier is internal provenance. Visible and accessible copy must not claim a company office interior when the result may be a building-level fallback.

## Async lifecycle

`PlacePhotoCarousel` owns a request identity composed from company ID, exact address, curated coordinates, and retry attempt.

The component:

- announces Places-library loading before lookup starts;
- defers provider work by one microtask so the throwaway React StrictMode setup cannot call Google;
- starts one lookup for the surviving setup;
- ignores all settlements whose identity no longer matches the current company and retry;
- does not rely on cancellation because `Place.searchByText()` has no abort signal;
- resets the visible index to the first photo when request identity changes;
- performs a fresh lookup after desktop/mobile remounts or a user Retry.

Google media URIs remain only in active React state and DOM image attributes. They must not appear in application logs, status text, normalized error messages, D1, KV, Cache Storage, local storage, source data, screenshots, or generated fixtures.

## Component boundaries

### `place-photo-client.ts`

A framework-free adapter that:

- runs company-first and address-fallback Text Search;
- applies bounded fields, result counts, and proximity validation;
- maps provider photos and mandatory author attribution into a typed result;
- returns `active` or `unavailable`;
- normalizes provider failures without embedding credentials or generated photo URIs.

### `place-photo-carousel.tsx`

A React boundary that:

- lazy-loads the Places library only in the configured production runtime;
- owns loading, active, unavailable, configuration-error, request-error, and retry states;
- renders one current photo rather than downloading all ten images at once;
- provides Previous and Next buttons with disabled end states;
- exposes a concise position indicator;
- hides navigation for a one-photo result;
- renders required author attribution over a contrast-preserving scrim;
- provides a deterministic zero-network test-mode surface.

### `office-media-gallery.tsx`

A shared composition that:

- renders Aerial View before Places photos in DOM order;
- uses one column below 1024px;
- uses two equal columns at and above 1024px;
- keeps each immediate media surface at 16:9;
- mounts only for an exact office anchor.

`DesktopJobDetailPanel` places the gallery immediately below company identity and before the job title. `JobDetailSheet` places it at the top of the existing scroll region, before office metadata. The mobile posting-action footer remains fixed and unchanged.

## Visual and interaction contract

### Desktop

The media row is a 1:1 grid. Aerial View remains on the left and Places photos occupy the right. Both slots use `min-width: 0`, the existing rounded media treatment, and stable 16:9 geometry.

### Mobile

Aerial View is full-width in the detail-sheet scroll area. The full-width Places carousel follows immediately below it. The stack must not cause horizontal overflow at 320px.

### Carousel

- One photo is visible at a time with `object-fit: cover`.
- Previous and Next are real labelled buttons with visible focus.
- The first photo disables Previous; the last disables Next.
- The position indicator uses `current / total` and updates with the active image.
- The carousel does not rotate automatically.
- The image itself is not a link.
- Every author attribution remains visible. Provider profile links open independently when supplied.
- The active image's alt text identifies it as a Google Places photo of the matched Place or office address and includes its position in the set.

## Runtime states

Aerial View and Places states are independent. Failure in either slot does not remove or replace the other.

- **Library loading:** announced neutral status.
- **Photo lookup loading:** announced neutral status.
- **Active:** current image, attribution, position, and bounded navigation.
- **Unavailable:** neutral status after both searches complete without eligible photos.
- **Request or library error:** local alert with the normalized provider error and Retry.
- **Configuration error:** the existing Google runtime configuration error contract.
- **Explicit test mode:** deterministic media-shaped placeholder with no Google request.

All states preserve the Places slot's 16:9 geometry.

## Initial verification scope

The first implementation pass uses quick, focused checks:

### Lookup client

- company query precedes address fallback;
- a nearby company result with photos suppresses fallback;
- missing, empty, or out-of-range results trigger fallback;
- photo URI and author attribution normalization are correct.

### Carousel

- active photo and attribution render;
- Previous and Next stop at collection boundaries;
- basic loading and unavailable states render accessibly;
- explicit test mode performs zero Google calls.

### Integration

- typecheck;
- lint, scoped to changed files when supported, otherwise the project command;
- the existing dev server responds through Tailscale;
- one desktop and one mobile browser check with deterministic test media.

The initial pass does not run the full regression suite, broad Playwright matrix, full axe sweep, live-provider automation, or committed screenshot refresh. Those checks will be selected after the rendered result is inspected and the visual behavior is locked.

## Documentation changes

- Update README runtime prerequisites to require Places API (New).
- Update `docs/data-sources.md` to include Places imagery in the runtime-only, no-persistence media boundary.
- Update the canonical product contract so desktop side-by-side and mobile stacked media become durable behavior only after the visual result is accepted.
- Add no runtime dependency and no environment variable.

## Acceptance criteria

- Expanded desktop details show equal-width Aerial View and Places media for exact office anchors.
- Mobile details show Places media below Aerial View in the scrollable sheet.
- Company-first lookup falls back to the curated building address and rejects distant results.
- The carousel exposes all returned photos up to ten with mandatory attribution.
- Navigation is bounded, keyboard accessible, non-autoplaying, and absent for a one-photo set.
- Loading, unavailable, configuration, and request-error states preserve layout and leave the rest of job details usable.
- Standard test mode performs no Places request.
- No Place ID, image URI, attribution payload, or Google media is persisted.
- The feature is available through the existing Tailscale dev-server URL for visual inspection.
