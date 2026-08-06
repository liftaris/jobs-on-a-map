# Google Aerial View Detail Preview Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Replace the desktop detail rail's expanded Photorealistic 3D Tiles viewer with a lazy Google Aerial View video while keeping the focused-company compact 3D preview and providing no expanded 3D fallback.

**Architecture:** A framework-free Aerial View client performs one abortable `lookupVideo(address)` request with the existing Google browser key in the `X-Goog-Api-Key` header and maps provider responses into a discriminated result. A React preview boundary owns loading, media, status, error, retry, and zero-network test-mode rendering. Desktop detail integration mounts this Aerial component, while the existing deck.gl preview is simplified to a compact-only component.

**Tech Stack:** React 19, TypeScript 6, Vite 8, Google Aerial View REST API, native HTML video, existing Google Maps runtime configuration, deck.gl compact preview, Vitest, Testing Library, Playwright, axe.

**Design:** `docs/superpowers/specs/2026-08-05-google-aerial-view-detail-design.md`

---

## Task 1: Add the abortable Aerial View lookup client

**Objective:** Convert documented Aerial View REST responses into a key-safe, typed application contract.

**Files:**
- Create: `src/components/aerial-view/aerial-view-client.ts`
- Create: `src/components/aerial-view/aerial-view-client.test.ts`

**Step 1: Write failing client tests**

Cover these exact behaviors with inert keys and signed-URI-shaped fixtures:

- request URL contains only the encoded `address` parameter;
- request headers contain `X-Goog-Api-Key`;
- ACTIVE prefers `MP4_HIGH`, then `MP4_MEDIUM`, then `MP4_LOW` landscape media;
- IMAGE landscape media becomes the optional poster;
- PROCESSING and FAILED become explicit results;
- 404 becomes `unavailable`;
- provider JSON errors retain the provider message;
- ACTIVE without a landscape MP4 throws an actionable malformed-response error;
- neither the key nor signed media URL appears in error text;
- the caller's abort signal is passed to `fetch`.

**Step 2: Verify red**

Run:

```bash
NODE_ENV=development bunx vitest run src/components/aerial-view/aerial-view-client.test.ts
```

Expected: FAIL because `aerial-view-client.ts` does not exist.

**Step 3: Implement the minimal client**

Use this public result shape:

```ts
export type AerialViewLookupResult =
  | { status: 'active'; videoUri: string; posterUri?: string }
  | { status: 'processing' }
  | { status: 'failed' }
  | { status: 'unavailable' }

export async function lookupAerialView({
  address,
  apiKey,
  signal,
}: {
  address: string
  apiKey: string
  signal: AbortSignal
}): Promise<AerialViewLookupResult>
```

Construct the endpoint with `new URL()`, set only `address`, and pass the API key through the request header. Parse the documented `state` and `uris` fields. Do not add caching, metadata preflight, generation, polling, HLS, or DASH support.

**Step 4: Verify green**

Run the focused client test and `bun run typecheck`.

Expected: all client tests pass and TypeScript exits 0.

**Step 5: Commit**

```bash
git add src/components/aerial-view/aerial-view-client.ts \
  src/components/aerial-view/aerial-view-client.test.ts
git commit -m "feat: add Google Aerial View lookup client"
```

---

## Task 2: Add the Aerial View media boundary

**Objective:** Render a native accessible video or an explicit local status without persistent media state or provider fallback.

**Files:**
- Create: `src/components/aerial-view/aerial-view-preview.tsx`
- Create: `src/components/aerial-view/aerial-view-preview.test.tsx`
- Create: `src/components/aerial-view/index.ts`

**Step 1: Write failing component tests**

Mock the client module and runtime configuration. Cover:

- loading state has stable 16:9 geometry and an announced status;
- ACTIVE renders one `<video controls playsInline preload="metadata">` with source and poster;
- the visible/screen-reader description identifies the curated office address and Google Aerial View;
- PROCESSING, FAILED, and unavailable results render exact local messages and no video;
- request error renders the raw normalized message and one Retry button;
- Retry performs exactly one additional lookup;
- unmount aborts the current request;
- production configuration error stays local;
- explicit Google test mode renders a deterministic zero-network placeholder and does not call the client;
- the API key and signed media URI are absent from text content and console output.

**Step 2: Verify red**

Run:

```bash
NODE_ENV=development bunx vitest run src/components/aerial-view/aerial-view-preview.test.tsx
```

Expected: FAIL because the component does not exist.

**Step 3: Implement the component**

`AerialViewPreview` accepts only:

```ts
type AerialViewPreviewProps = {
  company: Company
}
```

It reads `googleMapsConfig`, creates one `AbortController` per office/retry attempt, and renders `data-aerial-view-root` around all states. Per the 2026-08-06 implementation override, native video autoplays muted and inline, retains controls, and does not loop. Errors and status cards use existing shadcn `Button` and semantic Slate tokens.

**Step 4: Verify green**

Run both Aerial View test files and `bun run typecheck`.

Expected: all focused tests pass and TypeScript exits 0.

**Step 5: Commit**

```bash
git add src/components/aerial-view
git commit -m "feat: render accessible Aerial View media"
```

---

## Task 3: Replace the expanded detail preview and remove dead 3D behavior

**Objective:** Mount Aerial View in desktop details and make the Photorealistic 3D Tiles component compact-only.

**Files:**
- Modify: `src/components/jobs/desktop-job-detail-panel.tsx`
- Modify: `src/components/jobs/jobs.test.tsx`
- Modify: `src/components/three-d/photorealistic-building-preview.tsx`
- Modify: `src/components/three-d/photorealistic-building-renderer.tsx`
- Modify: `src/components/three-d/photorealistic-building-preview.test.tsx`
- Modify: `src/components/three-d/index.ts`

**Step 1: Change integration tests first**

Update job component tests to require:

- detail identity precedes `[data-aerial-view-root]`, which precedes the job title;
- expanded details contain no `[data-3d-preview-root="expanded"]`;
- focused results still contain exactly one compact 3D root;
- compact activation still opens Street View;
- the obsolete expanded `Open Street View` detail action is absent.

Run focused jobs tests and confirm they fail against the current expanded 3D implementation.

**Step 2: Integrate `AerialViewPreview`**

Replace the expanded `PhotorealisticBuildingPreview` call in `DesktopJobDetailPanel` with `AerialViewPreview company={company}`. The detail panel no longer reads `openStreetView`; Street View remains available through the map toggle and compact preview.

**Step 3: Simplify the 3D preview**

Remove the `variant` prop and all expanded branches from the preview and renderer. Keep only:

- lazy visibility loading;
- fixed compact camera;
- controller disabled;
- compact error/retry activation;
- attribution;
- Street View activation callback;
- `data-3d-preview-root="compact"`.

Delete interactive orbit/zoom/reset state, keyboard handlers, expanded help text, expanded action bar, and their tests. Do not leave a single-value variant type or compatibility overload.

**Step 4: Verify integration**

Run:

```bash
NODE_ENV=development bunx vitest run \
  src/components/aerial-view \
  src/components/three-d/photorealistic-building-preview.test.tsx \
  src/components/jobs/jobs.test.tsx
bun run typecheck
bun run lint
```

Expected: focused tests pass, no type errors, no lint findings.

**Step 5: Commit**

```bash
git add src/components/aerial-view src/components/jobs/desktop-job-detail-panel.tsx \
  src/components/jobs/jobs.test.tsx src/components/three-d
git commit -m "feat: replace expanded 3D preview with Aerial View"
```

---

## Task 4: Update browser contracts, live smoke, and documentation

**Objective:** Preserve zero-network standard tests, add bounded live evidence, and remove obsolete product language.

**Files:**
- Modify: `e2e/job-map.spec.ts`
- Modify: `e2e-live/google-live.spec.ts`
- Modify: `README.md`
- Modify: `docs/data-sources.md`
- Modify: `docs/superpowers/specs/2026-08-02-job-on-a-map-design.md`
- Modify: `docs/superpowers/specs/2026-08-05-glassy-sidebar-lofi-refactor-design.md` only where it describes the current expanded media contract

**Step 1: Update standard Playwright assertions**

In desktop detail flow:

- expect one visible `[data-aerial-view-root]`;
- expect zero expanded 3D roots;
- expect the deterministic Aerial View test placeholder;
- keep one compact 3D root before details and after Back;
- rename lifecycle test wording from one 3D preview to mutually exclusive compact 3D/Aerial surfaces;
- retain detail geometry, focus restoration, 320px overflow, and screenshot assertions.

**Step 2: Update the live Google smoke**

Keep main Google map, compact 3D Tiles, and Street View verification. In details, wait for one Aerial View root and accept one of the documented provider outcomes:

- active native video;
- processing status;
- unavailable status;
- provider-declared failed status.

If active, verify the video has a non-empty `currentSrc` or `src`. Do not screenshot the detail media and do not print its signed URI.

**Step 3: Update current documentation**

Document:

- compact focused-company preview uses Photorealistic 3D Tiles;
- expanded desktop detail uses Aerial View API video;
- Google imagery remains runtime-only and unpersisted;
- Aerial View API must be enabled;
- no `renderVideo`, auto-polling, or 3D detail fallback exists.

Historical implementation plans remain historical and are not rewritten.

**Step 4: Verify browser and documentation contracts**

Run standard Playwright and the opt-in Google live smoke when the local key/API configuration permits. Inspect browser screenshots only for app-owned UI geometry; do not add screenshots containing Aerial media.

**Step 5: Commit**

```bash
git add e2e/job-map.spec.ts e2e-live/google-live.spec.ts README.md \
  docs/data-sources.md docs/superpowers/specs/2026-08-02-job-on-a-map-design.md \
  docs/superpowers/specs/2026-08-05-glassy-sidebar-lofi-refactor-design.md
git commit -m "test: verify Aerial View detail lifecycle"
```

---

## Task 5: Run full verification and review

**Objective:** Prove the feature and repository remain healthy after the final edit.

**Files:**
- Review all files changed since `f88e5c3`
- Update generated app-owned screenshots only when standard Playwright intentionally changes them

**Step 1: Run repository gates with development React**

```bash
NODE_ENV=development bun run test:run
NODE_ENV=development bun run lint
NODE_ENV=development bun run typecheck
NODE_ENV=development bun run build
NODE_ENV=development bun run test:e2e
```

Expected: all commands exit 0; standard tests make zero Google/Aerial requests.

**Step 2: Run live provider smoke**

```bash
NODE_ENV=development bun run test:google-live
```

Expected: exit 0 if Aerial View API is enabled for the configured key. If Google returns unavailable/processing/failed for the selected office, the test still verifies the corresponding documented UI state. Authentication, authorization, CORS, or API-disabled errors are blockers, not acceptable skips.

**Step 3: Run source and secret/fossil checks**

Verify:

- no `variant="expanded"` or expanded 3D controls remain;
- `renderVideo` is absent from runtime source;
- no signed Aerial URI or API key appears in tracked files;
- `git diff --check` passes;
- working tree contains only intentional generated screenshot changes, if any.

Do not print credential values while checking.

**Step 4: Review the diff**

Review for:

- no media persistence;
- no request loop or hidden fallback;
- no stale state update after abort;
- no dead props/imports/tests;
- accessible native controls and status semantics;
- compact 3D and Street View behavior preserved.

**Step 5: Commit any verified final corrections**

Stage exact files only and use a conventional fix/test message. Do not push or open a PR.
