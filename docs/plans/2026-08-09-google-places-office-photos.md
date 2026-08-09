# Google Places Office Photos Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Add company-first, building-fallback Google Places photos beside desktop Aerial View and below mobile Aerial View, with runtime-only attribution-aware carousel media.

**Architecture:** A pure Places lookup adapter owns bounded Text Search, proximity validation, fallback, and photo normalization. A request-owned React carousel lazy-loads Places only inside expanded details. A shared responsive media composition integrates the existing Aerial View and the new carousel into desktop and mobile details.

**Tech Stack:** React 19, TypeScript 6, Vite 8, `@vis.gl/react-google-maps`, Google Maps JavaScript Places Library, Tailwind v4, Vitest, Testing Library, Playwright.

**Design:** `docs/superpowers/specs/2026-08-09-google-places-office-photos-design.md`

---

### Task 1: Implement bounded Places photo lookup

**Objective:** Search company first, fall back to the office address, reject distant candidates, and normalize up to ten attributed photos.

**Files:**
- Create: `src/components/place-photos/place-photo-client.ts`
- Create: `src/components/place-photos/place-photo-client.test.ts`

**Step 1: Write focused failing tests**

Cover:

```ts
it('uses a nearby company result with photos without searching the address')
it('falls back to the address when company results contain no usable photos')
it('rejects results outside 250 meters')
it('normalizes up to ten photos and their author attribution')
```

Use inert `Photo`, `Place`, `LatLng`, and `PlacesLibrary` fakes. Assert exact `searchByText()` requests:

```ts
{
  textQuery: `${company.name}, ${company.office.address}`,
  fields: ['id', 'displayName', 'formattedAddress', 'location', 'photos'],
  locationBias: {
    center: { lat: company.office.latitude, lng: company.office.longitude },
    radius: 250,
  },
  maxResultCount: 5,
}
```

The fallback changes only `textQuery` to `company.office.address`.

**Step 2: Run the focused test and verify red**

Run:

```bash
NODE_ENV=test bunx vitest run src/components/place-photos/place-photo-client.test.ts
```

Expected: FAIL because the client does not exist.

**Step 3: Implement the lookup contract**

Export:

```ts
export type PlacePhotoAuthor = {
  displayName: string
  uri?: string
}

export type PlacePhoto = {
  uri: string
  width: number
  height: number
  authors: PlacePhotoAuthor[]
}

export type PlacePhotoLookupResult =
  | {
      status: 'active'
      placeName: string
      formattedAddress?: string
      matchKind: 'company' | 'building'
      photos: PlacePhoto[]
    }
  | { status: 'unavailable' }

export async function lookupPlacePhotos(options: {
  companyName: string
  address: string
  latitude: number
  longitude: number
  places: google.maps.PlacesLibrary
}): Promise<PlacePhotoLookupResult>
```

Implementation requirements:

- Haversine distance validation at `<= 250` meters.
- `maxResultCount: 5` for both searches.
- Select the first nearby result containing at least one photo.
- Call `photo.getURI({ maxWidth: 1280, maxHeight: 720 })` only for the chosen Place.
- Slice provider photos to ten while preserving order.
- Retain author `displayName` and nonblank `uri`; do not retain provider objects or Place IDs.
- Return raw provider `Error` objects to the component; do not log.

**Step 4: Re-run the focused test**

Run the Task 1 command.

Expected: PASS.

**Step 5: Commit**

```bash
git add src/components/place-photos/place-photo-client.ts \
  src/components/place-photos/place-photo-client.test.ts
git commit -m "feat: add Places office photo lookup"
```

---

### Task 2: Build the request-owned photo carousel

**Objective:** Lazy-load Places in expanded details and render stable, attributed, bounded carousel states.

**Files:**
- Create: `src/components/place-photos/place-photo-carousel.tsx`
- Create: `src/components/place-photos/place-photo-carousel.test.tsx`
- Create: `src/components/place-photos/index.ts`

**Step 1: Write focused failing component tests**

Cover:

```ts
it('renders the current photo with attribution and bounded navigation')
it('hides navigation for one photo')
it('renders loading and unavailable states in a 16:9 slot')
it('uses a deterministic zero-network test-mode surface')
```

Use an active fixture with three photos. Assert:

- first photo starts at `1 / 3`;
- Previous begins disabled;
- Next advances to `2 / 3` and then `3 / 3`;
- Next is disabled on the last photo;
- the active `<img>` changes without rendering the inactive photo URIs;
- contributor text and links render;
- one photo has no navigation buttons;
- test mode never calls the loader or lookup client.

**Step 2: Run the focused component test and verify red**

```bash
NODE_ENV=test bunx vitest run src/components/place-photos/place-photo-carousel.test.tsx
```

Expected: FAIL because the component does not exist.

**Step 3: Implement runtime and state boundaries**

`PlacePhotoCarousel` accepts `company: Company` and renders one of:

```ts
{ status: 'library-loading' }
{ status: 'lookup-loading' }
{ status: 'active'; result: ActivePlacePhotoResult }
{ status: 'unavailable' }
{ status: 'error'; error: Error }
```

Requirements:

- Read the existing Google runtime configuration.
- In explicit test mode, render a deterministic `data-testid="place-photo-test-placeholder"` 16:9 surface without calling Google.
- In production, wait for `useApiIsLoaded()` and then call `google.maps.importLibrary('places')` inside the deferred request lifecycle.
- Use request identity `JSON.stringify([company.id, address, latitude, longitude, attempt])`.
- Queue provider startup in a microtask and ignore aborted throwaway setups.
- Ignore settlements from obsolete request identities.
- Reset the visible index to zero for a new active result.
- Render one `<img loading="lazy" decoding="async">` at a time.
- Render every current photo author on a contrast scrim; use anchors only when an author URI exists.
- Use labelled Previous/Next buttons with disabled endpoints and a non-live `current / total` indicator.
- Show local loading/unavailable status regions and an error alert with `Retry Places photos`.
- Do not log provider errors or media URIs.

**Step 4: Re-run the focused component test**

Run the Task 2 command.

Expected: PASS.

**Step 5: Commit**

```bash
git add src/components/place-photos
git commit -m "feat: add attributed Places photo carousel"
```

---

### Task 3: Integrate responsive office media

**Objective:** Compose Aerial View and Places photos side by side on desktop and stacked on mobile.

**Files:**
- Create: `src/components/place-photos/office-media-gallery.tsx`
- Modify: `src/components/place-photos/index.ts`
- Modify: `src/components/jobs/desktop-job-detail-panel.tsx`
- Modify: `src/components/jobs/job-detail-sheet.tsx`
- Modify: `src/components/jobs/jobs.test.tsx`

**Step 1: Add failing integration assertions**

Extend the existing job component tests to assert:

- desktop exact-anchor details contain one office-media root, one Aerial root, and one Places root;
- Aerial precedes Places, and the media gallery precedes the job title;
- mobile exact-anchor details contain the same two roots inside `data-mobile-detail-scroll`;
- Aerial precedes Places, and Places precedes office metadata;
- test-mode placeholders are deterministic and zero-network.

**Step 2: Run the focused integration test and verify red**

```bash
NODE_ENV=test bunx vitest run src/components/jobs/jobs.test.tsx
```

Expected: FAIL because the Places root and shared media gallery are absent.

**Step 3: Implement shared responsive composition**

Create:

```tsx
export function OfficeMediaGallery({ company }: { company: Company }) {
  return (
    <section
      data-office-media-root
      aria-label={`Office media for ${company.name}`}
      className="grid min-w-0 gap-2 lg:grid-cols-2"
    >
      <AerialViewPreview company={company} />
      <PlacePhotoCarousel company={company} />
    </section>
  )
}
```

Integration:

- Desktop: replace the direct `AerialViewPreview` with `OfficeMediaGallery` in its current position.
- Mobile: insert `OfficeMediaGallery` at the top of `data-mobile-detail-scroll`, before metadata.
- Guard both integrations with `hasExactCompanyAnchor(company)`.
- Preserve the mobile fixed footer and existing detail focus behavior.

**Step 4: Re-run the focused integration test**

Run the Task 3 command.

Expected: PASS.

**Step 5: Commit**

```bash
git add src/components/place-photos \
  src/components/jobs/desktop-job-detail-panel.tsx \
  src/components/jobs/job-detail-sheet.tsx \
  src/components/jobs/jobs.test.tsx
git commit -m "feat: add responsive office media gallery"
```

---

### Task 4: Update runtime documentation

**Objective:** Document the new Google API requirement and runtime-only imagery boundary.

**Files:**
- Modify: `README.md`
- Modify: `docs/data-sources.md`

**Step 1: Update prerequisites**

Change the Google Cloud requirement to include:

```text
Maps JavaScript API, Places API (New), and Aerial View API
```

Keep the existing browser-referrer/API restriction guidance.

**Step 2: Update the media boundary**

State that Places photos and author attribution load only at runtime, company lookup falls back to the curated building address, and no Place ID or media URI is persisted.

**Step 3: Verify documentation diff**

```bash
git diff --check
git diff -- README.md docs/data-sources.md
```

Expected: only the bounded runtime-prerequisite and media-boundary changes.

**Step 4: Commit**

```bash
git add README.md docs/data-sources.md
git commit -m "docs: document runtime Places imagery"
```

---

### Task 5: Run the quick inspection gate

**Objective:** Prove the focused implementation works and expose it through the current Tailscale dev server without running the broad regression matrix.

**Files:**
- No source changes unless the checks expose a defect.

**Step 1: Run focused tests**

```bash
NODE_ENV=test bunx vitest run \
  src/components/place-photos/place-photo-client.test.ts \
  src/components/place-photos/place-photo-carousel.test.tsx \
  src/components/jobs/jobs.test.tsx
```

Expected: all focused tests pass.

**Step 2: Run typecheck and lint**

```bash
bun run typecheck
bun run lint
```

Expected: both exit successfully.

**Step 3: Verify the HMR server and Tailscale route**

```bash
curl --fail --silent --show-error http://100.115.208.53:5173/
curl --fail --silent --show-error http://100.115.208.53:5173/api/health
```

Expected: app HTML and `{"status":"ok","schemaVersion":2}`.

**Step 4: Perform quick browser geometry checks**

Using the existing Playwright/browser tooling and explicit test mode:

- desktop viewport: confirm two equal media slots and no overlap;
- representative mobile viewport: confirm Aerial View above Places within the sheet scroll area;
- 320px viewport: confirm no horizontal overflow.

Do not capture or persist live Google imagery.

**Step 5: Inspect final state**

```bash
git diff --check
git status --short --branch
git log --oneline -5
```

Expected: clean feature branch with small implementation commits and no generated media artifacts.
