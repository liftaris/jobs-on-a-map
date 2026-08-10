# Map/List Marker Interaction Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Make company markers, identity stacks, job rows, camera movement, list expansion/scrolling, detail transitions, and selected-marker visuals behave as one reliable synchronized locator.

**Architecture:** Introduce revisioned office/stack/3D camera intents in the Office View context, consume them in one native/test camera controller, and compose marker/job selection centrally in `ReadyApp`. Keep query, focused company, transient highlight, and selected job distinct. Make list focus revisions wait for a visible `Activity` and scroll the owned Radix viewport. Preserve the outer 44px marker button while moving state outlines to the exact inner visual surface.

**Tech Stack:** React 19, TypeScript, `@vis.gl/react-google-maps`, Radix ScrollArea, Tailwind v4, Vitest/Testing Library, Playwright, axe, Bun.

**Authoritative design:** `docs/superpowers/specs/2026-08-09-map-list-marker-interactions-design.md`

---

## Execution strategy

Run these tasks serially. Tasks 1–4 overlap in `office-view-context.tsx`, `App.tsx`, and `job-map.tsx`; shared-directory parallelism would create write races and invalidate focused test evidence.

Every behavior task is test-first:

1. add the smallest failing regression;
2. run it and confirm the expected semantic failure;
3. implement only that slice;
4. rerun the focused test;
5. run adjacent tests before committing.

Do not alter query/filter semantics, office truth language, company-header toggle behavior, or the anonymous-cluster prohibition.

---

### Task 1: Define revisioned office and stack camera intents

**Objective:** Replace the weak `pan` request with explicit office, stack, and detail-3D camera commands while preserving stable action-context ownership.

**Files:**
- Modify: `src/components/map/office-view-context.tsx:11-104`
- Modify: `src/components/map/office-view-context.test.tsx`
- Modify: `src/hooks/use-job-search.test.tsx` only if action-identity coverage needs the renamed office action

**Step 1: Write failing context tests**

Add tests that assert:

```tsx
function ActionHarness() {
  const actions = useOfficeViewActions()
  return (
    <>
      <button onClick={() => actions.focusOffice('acme')}>office</button>
      <button onClick={() => actions.focusStack(['acme', 'beta'])}>stack</button>
    </>
  )
}
```

Expected state contracts:

```ts
expect(state.cameraRequest).toMatchObject({
  kind: 'office',
  companyId: 'acme',
  revision: 1,
})

expect(state.cameraRequest).toMatchObject({
  kind: 'stack',
  companyIds: ['acme', 'beta'],
  revision: 2,
})
```

Also assert:

- repeated `focusOffice('acme')` increments the revision;
- office/stack requests return `mode` from Street View to `'map'`;
- action-only consumers do not rerender when request state changes.

**Step 2: Run the focused test and verify red**

Run:

```bash
bunx vitest run src/components/map/office-view-context.test.tsx
```

Expected: FAIL because `focusOffice`, `focusStack`, and the typed stack request do not exist.

**Step 3: Implement the request union**

Use a discriminated union:

```ts
export type MapCameraRequest =
  | { kind: 'office'; companyId: string; revision: number }
  | { kind: 'stack'; companyIds: string[]; revision: number }
  | { kind: 'zoom-3d'; companyId: string; revision: number }
```

Update `OfficeViewActions`:

```ts
export type OfficeViewActions = {
  focusOffice: (companyId: string) => void
  focusStack: (companyIds: readonly string[]) => void
  zoomToOffice: (companyId: string) => void
  openStreetView: (companyId: string) => void
  showMap: () => void
}
```

Copy stack IDs when creating the request so callers cannot mutate context state:

```ts
const focusStack = useCallback((companyIds: readonly string[]) => {
  cameraRevisionRef.current += 1
  setState({ mode: 'map' })
  setCameraRequest({
    kind: 'stack',
    companyIds: [...companyIds],
    revision: cameraRevisionRef.current,
  })
}, [])
```

Keep the actions object memoized and remove `panToOffice` rather than retaining a pre-release compatibility shim.

**Step 4: Run focused and adjacent tests**

```bash
bunx vitest run src/components/map/office-view-context.test.tsx src/hooks/use-job-search.test.tsx
bun run typecheck
bun run lint
```

Expected: all pass, lint has zero warnings.

**Step 5: Commit**

```bash
git add src/components/map/office-view-context.tsx src/components/map/office-view-context.test.tsx src/hooks/use-job-search.test.tsx
git commit -m "refactor: model office and stack camera intents"
```

---

### Task 2: Implement standard office focus and bounds-based stack camera behavior

**Objective:** Make native Google and deterministic test cameras center/zoom offices and dissolve stacks using established map-camera behavior.

**Files:**
- Create: `src/components/map/map-camera-controller.test.tsx`
- Modify: `src/components/map/map-camera-controller.tsx`
- Modify: `src/components/map/job-map.tsx:508-697,898-967`
- Modify: `src/components/map/job-map.test.tsx` only for adapter-facing assertions

**Step 1: Write failing native-controller tests**

Mock one stable native map object with:

```ts
const map = {
  fitBounds: vi.fn(),
  getHeading: vi.fn(() => 0),
  getTilt: vi.fn(() => 0),
  getZoom: vi.fn(() => 10.8),
  moveCamera: vi.fn(),
  panTo: vi.fn(),
  setHeading: vi.fn(),
  setTilt: vi.fn(),
  setZoom: vi.fn(),
}
```

Cover:

1. office at city zoom calls `setZoom(14)`, resets heading/tilt, and `panTo(center)`;
2. office at zoom 16 preserves 16 and does not zoom out;
3. reduced motion calls one `moveCamera({ center, zoom, heading: 0, tilt: 0 })`;
4. distinct stack members under normal motion call `fitBounds(bounds, padding)` and reset standard-map orientation;
5. reduced-motion stack focus uses one immediate `moveCamera` to the bounds center at the stack-expansion floor;
6. co-located members use center plus zoom floor 13 instead of pathological single-point bounds;
7. a missing company is not marked handled, then executes after `groups` rerender with that company;
8. repeated revision executes again.

**Step 2: Run the new test and verify red**

```bash
bunx vitest run src/components/map/map-camera-controller.test.tsx
```

Expected: FAIL because the controller handles only `companyId` and `pan`/`zoom-3d`.

**Step 3: Implement camera constants and target resolution**

In `map-camera-controller.tsx`:

```ts
export const DEFAULT_MAP_ZOOM = 10.8
export const OFFICE_FOCUS_ZOOM = 14
export const STACK_EXPANSION_ZOOM = 13
const DETAIL_MAP_ZOOM = 17
const DETAIL_MAP_TILT = 45
const STACK_FIT_PADDING = 72
```

Extract small pure helpers:

```ts
function groupCenter(group: CompanyWithJobs): google.maps.LatLngLiteral
function resolveStackGroups(groups: CompanyWithJobs[], ids: readonly string[]): CompanyWithJobs[]
function hasDistinctStackBounds(groups: CompanyWithJobs[]): boolean
```

Do not set `handledRevisionRef` until a valid target has been resolved and a camera command has been issued.

For normal office motion:

```ts
map.setHeading(0)
map.setTilt(0)
if (currentZoom < OFFICE_FOCUS_ZOOM) map.setZoom(OFFICE_FOCUS_ZOOM)
map.panTo(center)
```

For reduced motion, use `moveCamera` with `Math.max(currentZoom, OFFICE_FOCUS_ZOOM)`.

For distinct stack bounds under normal motion, construct a real `google.maps.LatLngBounds`, extend every member anchor, and call `fitBounds(bounds, STACK_FIT_PADDING)`. Ensure a post-fit settled zoom floor without introducing a permanent listener or loop; remove one-shot listeners during cleanup. Under reduced motion, use one immediate `moveCamera({ center: bounds.getCenter(), zoom: Math.max(currentZoom, STACK_EXPANSION_ZOOM), heading: 0, tilt: 0 })`. For degenerate bounds, use the shared center and `STACK_EXPANSION_ZOOM` floor.

`fitBounds` resetting heading/tilt is intended for standard-map stack focus.

**Step 4: Mirror request behavior in `TestJobMap`**

Track:

```ts
type TestCameraState = {
  kind?: MapCameraRequest['kind']
  companyIds: string[]
}
```

Expose deterministic data attributes for browser tests:

```tsx
data-camera-kind={cameraState.kind}
data-camera-company-ids={cameraState.companyIds.join(',')}
data-camera-zoom={zoomLevel}
```

Office requests raise test zoom to the office floor representation; stack requests raise it past the low-zoom threshold so individual nodes replace the stack.

**Step 5: Run focused tests**

```bash
bunx vitest run src/components/map/map-camera-controller.test.tsx src/components/map/job-map.test.tsx
bun run typecheck
bun run lint
```

Expected: all pass, no warnings.

**Step 6: Commit**

```bash
git add src/components/map/map-camera-controller.tsx src/components/map/map-camera-controller.test.tsx src/components/map/job-map.tsx src/components/map/job-map.test.tsx
git commit -m "fix: focus map camera on offices and stacks"
```

---

### Task 3: Centralize marker/job selection and detail-exit semantics

**Objective:** Route marker and job activation through one product-state transition so the camera, selected marker, list group, and detail rail cannot diverge.

**Files:**
- Modify: `src/hooks/use-job-search.ts:115-170`
- Modify: `src/hooks/use-job-search.test.tsx`
- Modify: `src/App.tsx:19-50`
- Modify: `src/App.test.tsx`
- Modify: `src/components/layout/desktop-workspace.tsx`
- Modify: `src/components/layout/mobile-workspace.tsx`

**Step 1: Write failing hook/App tests**

Add hook-level assertions:

- `selectCompany('beta')` clears an open Acme job without invoking stale job-focus restoration;
- it sets focused/highlighted company and increments company revision;
- `selectJob(betaJob)` sets selected job, focused/highlighted company, and increments company revision;
- normal `clearSelectedJob()` still restores the originating job trigger.

Add App-level assertions with a test camera consumer or current test-map data attributes:

- clicking a Klaviyo job sets camera kind `office`, target `klaviyo`, and opens details;
- while details are open, clicking a different company marker closes details, returns the Job results rail, sets the new company marker selected, and scroll request revision changes;
- the old job trigger does not steal focus from the clicked marker.

**Step 2: Run red tests**

```bash
bunx vitest run src/hooks/use-job-search.test.tsx src/App.test.tsx
```

Expected: FAIL because job selection does not focus the company, marker selection does not close details, and marker activation does not call the camera action.

**Step 3: Implement state transitions**

In `useJobSearch`:

```ts
const selectCompany = useCallback((companyId: string) => {
  setSelectedJobId(undefined)
  setFocusedCompanyId(companyId)
  setCompanyFocusRevision((revision) => revision + 1)
  setHighlightedCompanyId(companyId)
}, [])
```

Do not call `restoreSelectedJobFocus` in this marker-driven transition.

Update `selectJob(job)` to also set `focusedCompanyId(job.companyId)` and increment company revision while preserving `jobFocusReturnRef` and `jobFocusReturnIdRef`.

In `ReadyApp`, compose stable callbacks:

```ts
const selectCompany = useCallback((companyId: string) => {
  selectSearchCompany(companyId)
  focusOffice(companyId)
}, [focusOffice, selectSearchCompany])

const selectJob = useCallback((job: Job) => {
  selectSearchJob(job)
  focusOffice(job.companyId)
}, [focusOffice, selectSearchJob])
```

Pass the composed company callback only to map surfaces. Keep company headers collapse-only.

**Step 4: Wire visible-list ownership**

Pass `active={!detailOpen}` from desktop and `active={props.view === 'list'}` from mobile into `JobList`. This prepares Task 4's scroll effect without changing headers.

**Step 5: Run focused and adjacent tests**

```bash
bunx vitest run src/hooks/use-job-search.test.tsx src/App.test.tsx src/components/jobs/jobs.test.tsx
bun run typecheck
bun run lint
```

Expected: all pass.

**Step 6: Commit**

```bash
git add src/hooks/use-job-search.ts src/hooks/use-job-search.test.tsx src/App.tsx src/App.test.tsx src/components/layout/desktop-workspace.tsx src/components/layout/mobile-workspace.tsx
git commit -m "fix: synchronize marker and job selection"
```

---

### Task 4: Scroll the visible owned list viewport reliably

**Objective:** Expand and scroll a focused company only when the list is visible, using the Radix viewport rather than document-level `scrollIntoView()`.

**Files:**
- Modify: `src/components/ui/scroll-area.tsx`
- Modify: `src/components/jobs/job-list.tsx:31-134`
- Modify: `src/components/jobs/job-list.test.tsx`
- Modify: `src/components/jobs/jobs.test.tsx` only if shared render helpers require the new `active` prop

**Step 1: Write failing scroll ownership tests**

Build a real scrollable viewport fixture. Stub `getBoundingClientRect()` for the viewport and target section, and spy on the viewport's `scrollTo`.

Required cases:

1. `active={false}` does not expand/scroll and does not mark the revision handled;
2. rerendering the same revision with `active={true}` expands the company and calls only `viewport.scrollTo`;
3. `scrollIntoView` is never called;
4. a new revision for the same company scrolls again;
5. reduced motion uses non-animated behavior;
6. a company arriving in a progressive groups update executes the pending request once visible.

**Step 2: Run red test**

```bash
bunx vitest run src/components/jobs/job-list.test.tsx
```

Expected: FAIL because `JobList` has no `active` contract, no viewport ref, and calls `scrollIntoView`.

**Step 3: Expose the Radix viewport ref**

Extend `ScrollArea` without changing existing callers:

```ts
type ScrollAreaProps = React.ComponentProps<typeof ScrollAreaPrimitive.Root> & {
  viewportRef?: React.Ref<HTMLDivElement>
}
```

Pass `viewportRef` to `ScrollAreaPrimitive.Viewport`.

**Step 4: Implement pending visible-list scrolling**

Add `active?: boolean` (default `true`) to `JobListProps` and keep a `viewportRef`.

The focus effect must return before updating `handledFocusRef` when:

- `active` is false;
- selected company is absent;
- viewport/target refs are missing.

After uncollapsing, use one `requestAnimationFrame` and actual rectangles:

```ts
const viewportRect = viewport.getBoundingClientRect()
const targetRect = target.getBoundingClientRect()
const top = Math.max(0, viewport.scrollTop + targetRect.top - viewportRect.top - 16)
viewport.scrollTo({ top, behavior })
handledFocusRef.current = focusKey
```

Use `behavior: 'auto'` under reduced motion and `'smooth'` otherwise. Cancel the frame on dependency change/unmount.

**Step 5: Run focused tests**

```bash
bunx vitest run src/components/jobs/job-list.test.tsx src/components/jobs/jobs.test.tsx src/App.test.tsx
bun run typecheck
bun run lint
```

Expected: all pass.

**Step 6: Commit**

```bash
git add src/components/ui/scroll-area.tsx src/components/jobs/job-list.tsx src/components/jobs/job-list.test.tsx src/components/jobs/jobs.test.tsx src/App.test.tsx
git commit -m "fix: scroll focused companies in the owned rail"
```

---

### Task 5: Make stack activation camera-driven

**Objective:** Use the stack's actual member bounds to move/zoom the map while leaving list selection untouched.

**Files:**
- Modify: `src/components/map/job-map.tsx:457-505,558-695,783-895,970-1083`
- Modify: `src/components/map/job-map.test.tsx`
- Modify: `e2e/job-map.spec.ts`

**Step 1: Write failing component tests**

Add tests asserting:

- stack click calls `focusStack` with the node's ordered `memberIds`;
- it does not call `onSelectCompany` or `onHighlightCompany` with a member;
- test adapter camera data changes to `kind="stack"` with all IDs;
- after the stack request crosses the threshold, the stack disappears and each member company marker is rendered;
- Escape/focus restoration remains green for manually expanded stack members.

**Step 2: Run red test**

```bash
bunx vitest run src/components/map/job-map.test.tsx
```

Expected: FAIL because `StackControl` only calls local `setExpandedStack`.

**Step 3: Wire the semantic stack action**

Consume `focusStack` in `JobMap` and pass an internal `onFocusStack` callback to `TestJobMap` and `GoogleJobMap`/`GoogleMarkerLayer`.

Stack click performs both:

```ts
setExpandedStack(node)
focusStack(node.memberIds)
```

Do not expose this callback through `JobMapProps`; stack camera ownership is internal to the map feature.

**Step 4: Extend Playwright behavior**

In the dense-map test:

- record stack member IDs;
- click the stack;
- assert test camera kind/IDs;
- assert the stack is replaced by individual markers;
- retain overlap and Escape-focus checks.

**Step 5: Run focused tests**

```bash
bunx vitest run src/components/map/job-map.test.tsx
bunx playwright test e2e/job-map.spec.ts --grep "dense default map|keyboard navigation"
```

Expected: pass in desktop and applicable mobile projects.

**Step 6: Commit**

```bash
git add src/components/map/job-map.tsx src/components/map/job-map.test.tsx e2e/job-map.spec.ts
git commit -m "fix: zoom identity stacks to their members"
```

---

### Task 6: Align marker interaction styling to the visible silhouette

**Objective:** Preserve accessible hit targets while making selected/highlight/focus outlines exactly match company and stack marker surfaces.

**Files:**
- Modify: `src/components/map/company-marker.tsx`
- Modify: `src/components/map/company-marker.test.tsx`
- Modify: `src/components/map/company-stack-marker.tsx`
- Modify: `src/components/map/company-stack-marker.test.tsx`
- Modify: `e2e/job-map.spec.ts`

**Step 1: Write failing surface tests**

For `CompanyMarker`, assert:

- outer button keeps `min-h-11 min-w-11` and no active ring class;
- one nested `[data-marker-surface]` contains logo, selected name, and count;
- selected, highlighted, and group-focus-visible styles are attached to that surface;
- `aria-pressed`, click, hover/focus ownership, and accessible name remain on the button.

For `CompanyStackMarker`, assert expanded/focus styles apply to `[data-stack-marker-surface]` and the button remains the sole semantic target.

**Step 2: Run red tests**

```bash
bunx vitest run src/components/map/company-marker.test.tsx src/components/map/company-stack-marker.test.tsx
```

Expected: FAIL because state rings currently live on the outer button and no visual-surface hooks exist.

**Step 3: Implement compound visual surfaces**

Company marker structure:

```tsx
<button className="group ... min-h-11 min-w-11 ...">
  <span
    data-marker-surface
    className={cn(
      'flex items-center rounded-lg ...',
      selected && 'ring-2 ring-primary ...',
      highlighted && !selected && 'ring-2 ring-ring/40 ...',
      'group-focus-visible:ring-3 group-focus-visible:ring-ring/50',
    )}
  >
    {/* logo, selected-only name, count */}
  </span>
</button>
```

Keep transforms on the button so hit geometry and visuals move together. Do not grow the surface for hover-only highlight; the company name remains selected-only.

Stack marker uses the same outer semantic target plus one explicit visible grid surface carrying expanded/focus styles.

**Step 4: Add rendered geometry assertions**

In Playwright after selecting a company marker:

- obtain button and surface rectangles;
- assert surface height matches the visible 28px compound marker while the button remains at least 44px;
- assert computed selected outline/ring is on the surface and absent from the transparent button;
- assert the surface contains logo/count and selected name;
- rerun marker overlap checks because selected surface width changes.

**Step 5: Run focused tests and screenshot workflow**

```bash
bunx vitest run src/components/map/company-marker.test.tsx src/components/map/company-stack-marker.test.tsx src/components/map/job-map.test.tsx
bunx playwright test e2e/job-map.spec.ts --grep "desktop search|dense default map"
```

Capture/refresh the selected desktop marker screenshot only if rendered pixels changed intentionally; do not retain byte-only PNG churn.

**Step 6: Commit**

```bash
git add src/components/map/company-marker.tsx src/components/map/company-marker.test.tsx src/components/map/company-stack-marker.tsx src/components/map/company-stack-marker.test.tsx e2e/job-map.spec.ts artifacts/
git commit -m "fix: align marker state with visible surfaces"
```

---

### Task 7: Verify full desktop/mobile interaction chains

**Objective:** Prove the complete behavior across real component ownership, hidden `Activity` timing, browser geometry, keyboard focus, and accessibility.

**Files:**
- Modify: `e2e/job-map.spec.ts`
- Modify: `e2e/accessibility.spec.ts` only if a new explicit error/selected state needs coverage
- Modify: integration tests only for gaps found during verification

**Step 1: Add complete browser regressions**

Desktop scenarios:

1. select a job and assert details plus office camera target;
2. click another company marker while details are open;
3. assert details close, Job results returns, marker remains focused/selected, target group expands, and owned rail scroll position moves to it;
4. assert old job trigger does not steal focus;
5. click a job row from the resulting group and assert same office camera target plus detail open.

Mobile scenario:

1. switch to Map;
2. select a marker while Jobs `Activity` is hidden;
3. assert drawer opens and the hidden list does not consume the scroll request;
4. activate **View jobs**;
5. assert the list toggle receives focus, target group is expanded, and its header is inside the visible list viewport.

Stack scenario:

- click an identity-aware stack;
- assert member-bounds camera intent and individual member markers;
- assert no company group becomes selected before an individual marker click.

**Step 2: Run focused browser suite**

```bash
bunx playwright test e2e/job-map.spec.ts
```

Expected: 11 applicable tests pass with only project-specific skips.

**Step 3: Run accessibility suite**

```bash
bunx playwright test e2e/accessibility.spec.ts
```

Expected: no serious or critical violations on desktop/mobile default and detail surfaces.

**Step 4: Run full project gates**

```bash
bun run test
bun run lint
bun run typecheck
bun run build
bun run test:e2e
bun install --frozen-lockfile
git diff --check
```

Expected:

- all client and Worker tests pass;
- lint has zero warnings/errors;
- typecheck and production build pass;
- production bundle checker remains green;
- Playwright/axe pass with only intentional project-specific skips;
- frozen install reports no changes;
- diff check is clean.

**Step 5: Review the complete diff**

Run two read-only reviewers:

1. spec compliance against R1–R13 in the authoritative design;
2. integration quality covering camera cleanup/list timing/focus/marker geometry.

Fix verified findings, rerun focused tests, and repeat review until PASS.

**Step 6: Commit final integration gaps**

If verification required changes, use `git status --short` to identify the exact integration-fix and regression files, stage only those paths, and commit them as `test: lock map-list interaction contracts`. If no changes remain, do not create an empty commit.

---

## Final acceptance checklist

- [ ] Marker selection centers and zooms its office without zooming out from a closer view.
- [ ] Job selection centers and zooms its office and opens details.
- [ ] A different marker closes stale details and reveals the correct company group.
- [ ] Mobile hidden-list selection scrolls only after **View jobs** reveals the list.
- [ ] Same-company repeated selection re-scrolls through revision identity.
- [ ] Stack selection fits member bounds and reveals individuals without selecting an arbitrary company.
- [ ] Company headers remain collapse-only.
- [ ] Marker selection/focus geometry follows the exact visible surface while retaining a 44px target.
- [ ] Keyboard Escape, roving order, and job-detail focus restoration remain correct.
- [ ] Dense markers remain non-overlapping at desktop/mobile/320px.
- [ ] Unit, Worker, build, lint, typecheck, Playwright, and axe gates pass.
- [ ] Final spec and code reviews report no residual actionable findings.
