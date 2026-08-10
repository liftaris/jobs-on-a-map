# Vercel React Performance Remediation Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Implement every approved Vercel React performance remediation while preserving JOAM's map, focus, data, and media contracts.

**Architecture:** First optimize pure data/Worker paths, then correct React derivation and ownership, then introduce the lazy Google feature boundary and preserved UI surfaces. Execute serially because the React/map units share `job-map.tsx`, workspace composition, and integration tests.

**Tech Stack:** React 19, TypeScript 6, Vite 8, Vitest, Playwright, Cloudflare Workers/D1/KV/Queues, Google Maps JavaScript API.

**Design:** `docs/superpowers/specs/2026-08-09-vercel-react-performance-remediation-design.md`

**Execution constraint:** Do not commit unless Kaio explicitly requests it.

---

## Requirements trace

| Requirement | Implementation unit |
|---|---|
| R4-R7, R12 classifier/regex work | U1 |
| R4, R6, R8-R9, R11 | U2 |
| R1-R3, R10, R12 imports/SVG, R13 | U3 |
| All requirements and scope boundaries | U4 |

## Implementation units

### U1. Optimize repository, feed, Worker, and classifier hot paths

**Goal:** Remove repeated search/feed/classifier work and the cold-feed D1 waterfall without changing output order or rule precedence.

**Execution note:** Test-first for each behavior slice.

**Files:**
- Modify: `src/data/repository.ts`
- Modify: `src/data/repository.test.ts`
- Modify: `src/data/worker-client/data-source.ts`
- Modify: `src/data/worker-client/data-source.test.ts`
- Modify: `worker/db/repository.ts`
- Modify: `worker/db/repository.test.ts`
- Modify: `src/data/job-boards/location.ts`
- Modify: `src/data/job-boards/location.test.ts`
- Modify: `src/data/roles/classifier.ts`
- Modify: `src/data/roles/classifier.test.ts`

**Steps:**

1. Add repository regressions proving repeated queries reuse precomputed normalized job haystacks while preserving exact match/group ordering.
2. Run `bunx vitest run src/data/repository.test.ts` and verify the new instrumentation/behavior assertion fails.
3. Hoist query regexes and build `{ job, normalizedHaystack }` once in `createJobRepository()`.
4. Run the repository tests and verify they pass.
5. Add feed-client regressions for exact cumulative dataset/progress/error ordering across company, retained, error, continuation, and completion records.
6. Refactor accumulation so one ordered envelope/error snapshot drives companies, jobs, counts, retained IDs, and emitted errors.
7. Run `bunx vitest run src/data/worker-client/data-source.test.ts`.
8. Add a D1 regression using a controlled database wrapper/deferred queries proving both reads start before either resolves, plus existing missing-run/pagination assertions.
9. Change `readColdProgress()` to start both prepared-query promises and await `Promise.all()`.
10. Run `bunx vitest run --config vitest.worker.config.ts worker/db/repository.test.ts`.
11. Add location regressions with an eligible label before a later remote-New-York label, ordinary exclusions, overrides, and multi-label precedence.
12. Refactor `classifyNycLocation()` to classify each non-override label once while preserving `remote > eligible > first exclusion`.
13. Hoist static location and role regexes to named module constants without changing order or flags.
14. Run `bunx vitest run src/data/job-boards/location.test.ts src/data/roles/classifier.test.ts`.
15. Run `bun run typecheck` and `bun run lint` before leaving the unit.

**Verification:** All five focused suites pass; generated datasets, feed progress, D1 pagination, location decisions, and role decisions remain byte/structurally equivalent.

### U2. Correct React scheduling, context ownership, and marker derivation

**Goal:** Keep urgent interaction state responsive and eliminate effect-driven derived map state without weakening focus or error behavior.

**Execution note:** Characterization-first for focus/keyboard behavior, then test-first for new scheduling/ownership contracts.

**Files:**
- Modify: `src/hooks/use-job-search.ts`
- Create: `src/hooks/use-job-search.test.tsx`
- Modify: `src/hooks/use-job-data.ts`
- Modify: `src/App.test.tsx`
- Modify: `src/components/map/office-view-context.tsx`
- Modify: `src/components/map/office-view-context.test.tsx`
- Modify: `src/App.tsx`
- Modify: `src/components/jobs/desktop-job-detail-panel.tsx`
- Modify: `src/components/map/job-map.tsx`
- Modify: `src/components/map/job-map.test.tsx`
- Modify: `src/components/map/company-stack-marker.tsx`
- Modify: `src/components/map/company-stack-marker.test.tsx`

**Steps:**

1. Add an App regression showing the controlled query/URL updates immediately while result-dependent cleanup follows the deferred result generation.
2. Run the focused App test and verify failure.
3. Add `useDeferredValue(query)` in `useJobSearch()` and move search/group/filter-removal generation tracking to the deferred query.
4. Stabilize search action callbacks and memoize desktop/mobile workspace boundaries so urgent raw-query renders do not traverse the previous result tree.
5. Add hook/App coverage proving the first ready feed state renders urgently, later ready emissions can be transitioned, and errors remain urgent.
6. Implement first-ready urgent/subsequent-ready `startTransition` scheduling inside each load generation.
7. Run `bunx vitest run src/App.test.tsx`.
8. Add context render-count tests: action-only consumers must not rerender for state-only camera/Street View changes.
9. Split Office View state/actions contexts, add focused hooks, update all consumers, and delete the combined hook.
10. Run `bunx vitest run src/components/map/office-view-context.test.tsx src/App.test.tsx src/components/jobs/jobs.test.tsx`.
11. Characterize visible-marker order, focus restoration when a focused node disappears, projection failure, selection, and low-zoom stack behavior in `job-map.test.tsx`.
12. Extract a pure marker-layout calculation returning `{ snapshot, error }`; memoize it from actual layout inputs.
13. Keep error reporting and focus restoration as effects, capturing the previously focused map node before the next snapshot replaces it.
14. Derive the effective roving node from current keyboard order during render and remove its normalization effect.
15. Add stack-logo regressions proving parent rerenders do not retry a failed URL and a changed URL does retry.
16. Replace the reset effect with URL-keyed failure state and direct missing-logo derivation.
17. Run `bunx vitest run src/components/map/job-map.test.tsx src/components/map/company-stack-marker.test.tsx`.
18. Run `bun run typecheck` and `bun run lint`.

**Verification:** Search remains controlled, feed scheduling is priority-correct, action-only context consumers stay stable, marker geometry/order is unchanged, visible-only keyboard/focus tests pass, and stack logos do not flicker/retry from referential churn.

### U3. Isolate Google features, preserve workspace state, and shrink the import graph

**Goal:** Remove Google/map code and network work from the default mobile list while preserving desktop map immediacy and list/map/detail state.

**Execution note:** Test-first for request/mount/state contracts; mechanical direct-import conversion after behavior is green.

**Files:**
- Create: `src/components/map/job-map-feature.tsx`
- Create: `src/components/map/job-map-feature-loader.ts`
- Create: `src/components/map/lazy-job-map-feature.tsx`
- Create: `src/components/map/lazy-job-map-feature.test.tsx`
- Create: `src/components/lazy-import-error-boundary.tsx`
- Create: `src/components/place-photos/office-media-gallery-loader.ts`
- Create: `src/components/place-photos/lazy-office-media-gallery.tsx`
- Create: `src/components/place-photos/lazy-office-media-gallery.test.tsx`
- Create: `src/lucide-icon-modules.d.ts`
- Modify: `src/main.tsx`
- Modify: `vite.config.ts`
- Modify: `src/components/map/google-maps-provider.tsx`
- Modify: `src/components/map/street-view-controller.tsx`
- Modify: `src/components/map/street-view-controller.test.tsx`
- Modify: `src/components/map/job-map.tsx`
- Modify: `src/components/layout/desktop-workspace.tsx`
- Modify: `src/components/layout/mobile-workspace.tsx`
- Modify: `src/components/jobs/desktop-job-detail-panel.tsx`
- Modify: `src/components/jobs/job-detail-sheet.tsx`
- Modify: `src/components/jobs/company-group-header.tsx`
- Modify: `src/App.test.tsx`
- Modify: `src/components/jobs/jobs.test.tsx`
- Modify: `src/components/map/job-map.test.tsx`
- Modify: `e2e/job-map.spec.ts`
- Modify: production component files importing `radix-ui` or `lucide-react`
- Modify: `package.json`
- Modify: `bun.lock`
- Modify: `scripts/check-production-bundle.ts`

**Steps:**

1. Add component/browser regressions proving default mobile Jobs does not mount the map feature, Map intent does, desktop mounts it immediately, detail media still mounts Aerial/Places surfaces, and transient lazy-chunk failures can retry successfully.
2. Add state-preservation regressions for desktop collapsed/scroll state across detail/back and mobile list/map state across repeated toggles.
3. Run focused App/jobs/map tests and capture failures.
4. Create the module-cached lazy map loader. It preconnects Maps origins and exports preload + Suspense-backed feature rendering.
5. Add `JobMapFeature` owning `GoogleMapsProvider` and `JobMap`; remove the provider from `main.tsx`.
6. Preload the map feature at startup on desktop and on pointer/focus intent for the mobile Map control.
7. Remove eager `geometry` loading from `GoogleMapsProvider`; import `streetView` and `geometry` in parallel only when Street View activates, with a focused controller regression.
8. Create lazy office media loading so Google provider/Places/Aerial code is not part of the default mobile list path. Preconnect Aerial only when exact-office media is requested.
9. Keep desktop map immediate/persistent. Wrap desktop list/detail surfaces in `Activity` while retaining a single visible/focusable rail.
10. Keep mobile list and a visited map in `Activity`; do not create the map before first activation. Enable `reuseMaps` and verify re-show resize/idle behavior.
11. Move chevron transform/transition classes to a span wrapper.
12. Convert all supported Radix imports to `radix-ui/<primitive>` and Lucide icons to verified statically analyzable ESM modules; pin Lucide exactly because those deep modules are not public typed exports.
13. Pre-optimize `@vis.gl/react-google-maps` in Vite so a cold dev server does not reload active pages when the lazy map feature first mounts.
14. Extend the production bundle check to traverse the entry asset's complete static import closure and assert Google Maps/provider and office-media sentinels are absent from every eager chunk while still present in lazy chunks. Keep existing test-fixture leak checks across every emitted client artifact.
15. Run `bun run typecheck`, `bun run lint`, and focused component suites.
16. Build with production-style dummy Google configuration and run a strict local server. Use Playwright request interception to prove 390px default Jobs makes no `maps.googleapis.com` request, Map intent does, and desktop map still requests it.
17. Clear Vite's dependency cache and run `bunx playwright test e2e/job-map.spec.ts` to prove cold-start stability.

**Verification:** The default mobile list neither downloads nor executes the Google map feature; desktop remains map-first; state/focus contracts survive Activity switches; direct imports typecheck; production entry excludes map/provider/media code.

### U4. Integration review and full quality gates

**Goal:** Prove the complete remediation works together and did not weaken JOAM's durable contracts.

**Files:**
- Review all changed files
- Update tests only for integration gaps found during verification

**Steps:**

1. Run `bun run test`.
2. Run `bun run lint`.
3. Run `bun run typecheck`.
4. Run `bun run build` and record client entry/lazy chunk sizes.
5. Run `bun run test:e2e` with strict server ownership.
6. Run the accessibility suite and confirm zero serious/critical issues.
7. Verify desktop, mobile, minimum desktop split, and 320px geometry for list, map, selected company, detail, and back/toggle flows.
8. Run `git diff --check`, `git status --short`, and inspect the full diff for scope creep, dead imports, stale barrels, accidental secret output, and generated artifacts.
9. Dispatch read-only spec-compliance and code-quality reviewers. Resolve every verified issue and rerun affected gates.
10. Report exact commands, test counts, bundle evidence, residual risks, and changed files. Do not commit.

**Verification:** Every design requirement is traced to passing tests or measured browser/build evidence; the checkout contains only intentional source/test/design/plan changes.
