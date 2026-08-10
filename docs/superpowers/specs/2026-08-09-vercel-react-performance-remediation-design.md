# Vercel React Performance Remediation Design

**Status:** Implemented and verified on 2026-08-09

## Goal

Resolve every verified finding from the Vercel React Best Practices audit without changing JOAM's product behavior, data-honesty rules, or visual design. Improve default mobile loading, search responsiveness, progressive-feed scheduling, map/list state preservation, Worker cold-feed latency, and build graph size.

## Requirements

- **R1:** The default mobile Jobs view must not load the Google Maps JavaScript API or map feature bundle.
- **R2:** Desktop must retain its persistent map, and mobile must continue to expose full-height Jobs and Map views.
- **R3:** Remove eager Google Maps `geometry` loading. Street View must import `streetView` and `geometry` together only when activated; Places remains loaded only when exact-office photo media is mounted.
- **R4:** Keep raw search input and URL state immediate while deferring expensive result/list/map derivation.
- **R5:** Normalize each job's searchable title/company haystack once per dataset, not once per keystroke.
- **R6:** Commit the first usable feed state urgently, schedule later progressive ready states as transitions, and derive one cumulative snapshot per emission.
- **R7:** Parallelize independent cold-feed D1 reads without changing invalid-run behavior.
- **R8:** Action-only Office View consumers must not subscribe to camera or Street View state.
- **R9:** Marker layout must be a pure memoized derivation; error reporting and focus restoration remain post-commit concerns. Keyboard order must never expose hidden markers.
- **R10:** Desktop list/detail and mobile list/map switches must preserve local UI state and existing focus behavior. Google map reuse must prevent avoidable map reconstruction.
- **R11:** Stack-logo failure state must be keyed to the failed logo URL and must not reset from referential churn.
- **R12:** Replace verified Radix and Lucide barrel imports with typechecked direct subpath imports; hoist static regular expressions; classify each location label once; animate the company chevron wrapper rather than the SVG.
- **R13:** Add resource hints only when the corresponding Google feature is immediate or likely; do not globally preconnect Aerial View for users who never open details.

## Scope boundaries

- No visual redesign, new product capability, authentication, provider fallback, route planning, or data-persistence change.
- No React Compiler, SWR, or new performance framework.
- Google media remains runtime-only and `no-store`; no signed URL, Place payload, Aerial media, or photo is persisted.
- No compatibility shims. This is a pre-release codebase, so internal hook and component contracts may be corrected directly.
- Preserve dense-marker identity, visible-only keyboard order, focus restoration, 320px behavior, reduced motion, and the desktop persistent-map contract.
- No commit unless Kaio explicitly requests one.

## Architecture

### 1. Google feature and bundle boundary

Remove `GoogleMapsProvider` from `main.tsx`. Add a lazily imported `JobMapFeature` that owns both `GoogleMapsProvider` and `JobMap`.

- Desktop renders the lazy feature immediately and starts its import early based on the desktop media query.
- Mobile does not import or mount the feature until the Map view is selected. Pointer/focus intent on the Map control starts the import and Maps preconnect early.
- The feature import function is module-cached so preload and React lazy rendering share one promise.
- Vite pre-optimizes `@vis.gl/react-google-maps` at dev-server startup so first lazy activation does not trigger a dependency-optimizer reload across active pages.
- `OfficeMediaGallery` owns a provider for its Places-dependent carousel. Aerial View remains an ordinary no-store REST lookup.
- Remove `libraries={['geometry']}`. Street View loads `streetView` and `geometry` in parallel on activation, while Places continues to load through `google.maps.importLibrary('places')` only in the exact-office photo component.
- Add Maps preconnects on desktop/map intent. Add Aerial View preconnect when exact-office detail media renders.

This preserves the initial desktop map while removing the map bundle and Google script from the default mobile list path.

### 2. Search and feed pipeline

`createJobRepository()` builds a search index containing each job and its normalized `title + company` haystack. `search()` normalizes only the query, then filters the index.

`useJobSearch()` keeps `query` immediate for the controlled input and URL. It derives `deferredQuery = useDeferredValue(query)` and calculates jobs/groups from that value. Filter-driven selected-job cleanup tracks deferred query generations so it never compares a new query to stale results.

Search actions remain referentially stable, and desktop/mobile workspace components are memoized. An urgent raw-query render therefore updates only the search controls; the expensive result/map subtree keeps its previous deferred props until the deferred render is ready.

`useJobData()` treats the first ready emission as urgent. Subsequent ready emissions use `startTransition`; loading, terminal errors, and retries remain urgent.

The Worker client sorts accumulated envelopes/errors once per emission and derives companies, jobs, counts, retained IDs, and errors from that ordered snapshot in one pass. It continues to validate and emit progressively; only redundant iteration/allocation changes.

### 3. Worker and classifier hot paths

`readColdProgress()` starts the refresh-run and board-progress queries together and awaits both. A missing run still returns `null`; the extra board result is ignored. Existing query bounds and result mapping stay unchanged.

Location classification performs the override pass, then classifies each label once while recording the first remote exclusion, eligible decision, and ordinary exclusion. Final precedence remains remote exclusion, then eligible, then first exclusion.

Static search, role, and location regexes move to named module constants with their current flags and ordering.

### 4. React ownership and marker derivation

Split Office View into stable action and changing state contexts.

- `ReadyApp` and `DesktopJobDetailPanel` consume actions only.
- `JobMap` consumes state and actions.
- Remove the combined hook rather than retaining a legacy shim.

Extract marker layout into a pure calculation that returns `{ snapshot, error }` and memoize it from groups, projection, viewport, zoom/settled revision, selection, and stack expansion. DOM focus restoration and error reporting remain effects. Capture the previously focused map node before the new snapshot replaces the old DOM, then restore only when that node leaves the visible set.

Derive the effective roving node from the current keyboard order during render. State stores user intent; it no longer needs a normalization effect.

Stack markers track the failed logo URL per company. Missing logos derive directly from `logoPath`; a changed URL retries naturally without an effect reset.

### 5. Preserved surfaces

Desktop keeps `JobList` under `Activity`, hidden while details are visible. This preserves collapsed groups and scroll DOM while the detail rail remains the only visible/focusable surface.

Mobile keeps Jobs and a previously visited Map under separate `Activity` boundaries. The map is never created on the default list path. Once visited, the React subtree and camera state are preserved; `Map` enables provider-level instance reuse for effect reconnects. Tests must verify map resize/idle behavior after re-showing.

The company-header chevron receives a wrapping span; transform and transition classes move to the wrapper.

### 6. Package imports

Use supported `radix-ui/<primitive>` subpaths. Use the verified Lucide ESM icon modules that passed the existing TypeScript configuration, and pin Lucide exactly because those modules are not public typed exports. Keep direct imports explicit and statically analyzable. This targets build/HMR graph size; no runtime bundle-size claim is required.

## Error handling

- Lazy map/media failures surface through designed error UI with raw diagnostics and accessible Retry actions. Retry recreates the cached `React.lazy` component; map retry also clears the shared import promise.
- Existing Google loader, projection, Street View, Aerial View, and Places errors retain their raw designed states.
- Transition scheduling must not delay terminal feed failures or retry state.
- Marker calculation errors produce an empty snapshot and report once through the existing map error path.
- D1 errors still reject; parallelization must not swallow either query failure.

## Testing and verification

Add focused regressions before changing behavior:

1. Repository search index returns identical ordering/matches and does not renormalize job haystacks per query.
2. Deferred search keeps the input/URL immediate and applies result-dependent cleanup only after deferred results update.
3. Feed hook commits first ready urgently and transitions later ready emissions while keeping errors urgent.
4. Cumulative feed snapshots preserve exact dataset/progress/error ordering.
5. Cold progress launches both D1 reads and preserves missing-run and pagination behavior.
6. Office action-only consumers do not rerender on state-only updates.
7. Marker calculation and roving focus preserve visible-only keyboard/focus behavior without chained state effects.
8. Stack-logo failures survive parent rerenders and retry only when the URL changes.
9. Desktop list collapse/scroll state survives detail open/back; focus returns to the originating job.
10. Mobile map/list toggles preserve list state and map camera/interaction behavior after re-showing.
11. Default mobile production-style browser load makes no Google Maps request; Map intent does.
12. Direct imports typecheck; production build keeps the map/provider out of the default entry path.
13. Existing component, Worker, Playwright geometry/interaction, and axe contracts remain green.

Final gates:

- `bun run test`
- `bun run lint`
- `bun run typecheck`
- `bun run build`
- focused Playwright interaction/geometry tests
- accessibility suite
- production bundle/request comparison at desktop and mobile
- production fixture-leak scanning across every emitted client artifact and eager-feature scanning across the entry's static JavaScript import closure
- clean `git diff --check` and reviewed diff

## Non-goals and rejected alternatives

- Runtime-only remediation was rejected because it leaves verified build and low-level hot-path defects.
- React Compiler/import plugins were rejected because they broaden architecture and hide fixable ownership/import problems.
- Lazy-loading detail panels alone is not a target: the audit probe showed little initial gzip improvement because shared dependencies remained eager. The useful split is the Google map/provider feature boundary.
