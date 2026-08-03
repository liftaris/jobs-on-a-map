# Job on a Map PoC Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Deliver a production-quality responsive NYC map/list browser backed by a checked-in snapshot of at least 20 technology companies and 100 real openings.

**Architecture:** A Vite React TypeScript single-page application owns URL-backed search and selection state. Pure repository and marker-layout modules derive filtered jobs and screen-space marker offsets from static typed data. MapLibre renders an OpenFreeMap basemap; shadcn primitives compose the responsive result, detail, and mobile sheet UI.

**Tech Stack:** Vite, React 19, TypeScript, Tailwind CSS, shadcn/ui, MapLibre GL JS, react-map-gl, Vitest, Testing Library, Playwright, axe-core.

---

### Task 1: Scaffold and enforce the quality baseline

**Objective:** Create a runnable Vite React TypeScript app with formatting, linting, typecheck, unit-test, and browser-test commands.

**Files:**
- Create: `package.json`
- Create: `vite.config.ts`
- Create: `tsconfig.json`
- Create: `eslint.config.js`
- Create: `index.html`
- Create: `src/main.tsx`
- Create: `src/app.tsx`
- Create: `src/index.css`
- Create: `.gitignore`
- Create: `playwright.config.ts`

**Steps:**
1. Scaffold the Vite React TypeScript template in the existing directory.
2. Install Tailwind, shadcn prerequisites, MapLibre, react-map-gl, Lucide, Vitest, Testing Library, Playwright, and axe-core.
3. Add scripts for `dev`, `build`, `lint`, `typecheck`, `test`, and `test:e2e`.
4. Render a semantic application shell smoke target.
5. Run lint, typecheck, test, and build.
6. Commit the scaffold.

### Task 2: Add shadcn primitives and design tokens

**Objective:** Establish the visual system and reusable accessible primitives before product composition.

**Files:**
- Create: `components.json`
- Create: `src/lib/utils.ts`
- Create: `src/components/ui/button.tsx`
- Create: `src/components/ui/input.tsx`
- Create: `src/components/ui/badge.tsx`
- Create: `src/components/ui/card.tsx`
- Create: `src/components/ui/sheet.tsx`
- Create: `src/components/ui/drawer.tsx`
- Create: `src/components/ui/tabs.tsx`
- Create: `src/components/ui/scroll-area.tsx`
- Create: `src/components/ui/tooltip.tsx`
- Create: `src/components/ui/skeleton.tsx`
- Modify: `src/index.css`

**Steps:**
1. Initialize shadcn for Vite without replacing project configuration.
2. Add only the primitives required by the approved interface.
3. Define ink, teal, cyan, paper, border, radius, typography, focus, and motion tokens.
4. Add reduced-motion and touch-target rules.
5. Render and smoke-test primitives.
6. Commit the visual foundation.

### Task 3: Assemble and validate the static dataset

**Objective:** Check in a factual Manhattan snapshot with at least 20 companies and 100 current NYC-labeled openings.

**Files:**
- Create: `src/data/types.ts`
- Create: `src/data/jobs.ts`
- Create: `src/data/validate.ts`
- Create: `src/data/validate.test.ts`
- Create: `public/logos/*.svg`
- Create: `docs/data-sources.md`

**Steps:**
1. Define strict `Company`, `Job`, office, salary, and source types.
2. Write failing tests for unique IDs, valid coordinates, canonical HTTPS source URLs, minimum company/job counts, valid foreign keys, and non-empty fields.
3. Fetch a one-time candidate snapshot from documented public Greenhouse, Ashby, and Lever boards.
4. Hand-review company selection, primary Manhattan office coordinates, NYC location labels, and canonical URLs.
5. Generate local SVG logo assets with deterministic monogram fallback coverage.
6. Run dataset tests and manually open a sample of source URLs.
7. Document capture date and source-board provenance without shipping ingestion code.
8. Commit the validated snapshot.

### Task 4: Build repository queries and URL state

**Objective:** Implement deterministic search, grouping, counts, and shareable state independently of UI.

**Files:**
- Create: `src/data/repository.ts`
- Create: `src/data/repository.test.ts`
- Create: `src/lib/url-state.ts`
- Create: `src/lib/url-state.test.ts`
- Create: `src/hooks/use-job-search.ts`

**Steps:**
1. Write failing tests for normalized keyword matching over title/company, empty query behavior, company focus, stable ordering, and result grouping.
2. Implement pure repository functions.
3. Write failing tests for parsing and serializing `q`, `company`, and `view` while ignoring invalid values.
4. Implement the URL state adapter with history replacement during typing and push semantics for deliberate selection.
5. Run unit tests, randomize test order if supported, and commit.

### Task 5: Implement smart marker layout

**Objective:** Keep company identity visible in dense map regions without anonymous numerical clusters.

**Files:**
- Create: `src/lib/marker-layout.ts`
- Create: `src/lib/marker-layout.test.ts`

**Steps:**
1. Write failing tests for collision grouping, deterministic ring offsets, two-ring/spiral overflow, selected-marker priority, zero offsets for isolated markers, and stable output independent of input order.
2. Implement union-find proximity grouping in projected screen space.
3. Implement deterministic radial and spiral offsets bounded by viewport edges.
4. Verify repeated runs produce byte-equivalent layout results.
5. Commit the pure algorithm.

### Task 6: Build the map and marker interactions

**Objective:** Render the OpenFreeMap basemap, logo/count markers, selection, focus, and designed failure state.

**Files:**
- Create: `src/components/map/job-map.tsx`
- Create: `src/components/map/company-marker.tsx`
- Create: `src/components/map/map-error.tsx`
- Create: `src/components/map/map-legend.tsx`
- Create: `src/components/map/job-map.test.tsx`

**Steps:**
1. Write component tests for marker accessible names, selection callbacks, keyboard activation, count updates, and error-state list continuity.
2. Initialize MapLibre once and recompute projected collision groups after `moveend`/`zoomend`.
3. Render local logos, count tabs, selected labels, and constellation offsets.
4. Add navigation controls, Manhattan bounds, attribution, and map loading skeleton.
5. Add keyboard focus synchronization and reduced-motion camera behavior.
6. Run tests and commit.

### Task 7: Build search, results, and details

**Objective:** Create the useful Zillow-like browsing surface using shadcn components.

**Files:**
- Create: `src/components/search/search-bar.tsx`
- Create: `src/components/jobs/job-list.tsx`
- Create: `src/components/jobs/job-card.tsx`
- Create: `src/components/jobs/job-detail.tsx`
- Create: `src/components/jobs/company-focus-banner.tsx`
- Create: `src/components/jobs/empty-results.tsx`
- Create: `src/components/jobs/jobs.test.tsx`

**Steps:**
1. Write failing tests for typing, clearing, result counts, empty state, company-focus clearing, focus/hover callbacks, and canonical external links.
2. Compose Input, Button, Card, Badge, ScrollArea, and Sheet primitives.
3. Implement compact editorial cards with truthful omission of unknown salary/policy metadata.
4. Implement selected-job details with source and capture-date disclosure.
5. Add scroll-to-selected behavior without hijacking normal keyboard navigation.
6. Run tests and commit.

### Task 8: Compose responsive desktop and mobile workspaces

**Objective:** Deliver complete desktop and phone workflows rather than a collapsed desktop compromise.

**Files:**
- Create: `src/components/layout/app-header.tsx`
- Create: `src/components/layout/desktop-workspace.tsx`
- Create: `src/components/layout/mobile-workspace.tsx`
- Create: `src/components/layout/mobile-company-drawer.tsx`
- Create: `src/hooks/use-media-query.ts`
- Modify: `src/app.tsx`
- Modify: `src/index.css`
- Test: `src/app.test.tsx`

**Steps:**
1. Write failing integration tests for desktop split view and mobile map/list switching.
2. Compose shared state into both workspaces without duplicating search or repository logic.
3. Add mobile company drawer and job detail sheet focus restoration.
4. Verify resize transitions preserve query and selection.
5. Run component tests at both responsive breakpoints and commit.

### Task 9: Add browser verification and polish

**Objective:** Exercise the complete product in Chromium and fix visual, responsive, and accessibility defects.

**Files:**
- Create: `e2e/job-map.spec.ts`
- Create: `e2e/accessibility.spec.ts`
- Create: `README.md`
- Modify: product files as findings require.

**Steps:**
1. Install the Playwright Chromium runtime.
2. Write desktop and mobile smoke tests for initial load, search, marker selection, list focus, empty state, view switching, and source links.
3. Add axe checks for serious/critical violations.
4. Capture desktop and mobile screenshots and inspect them at full size.
5. Test map-style failure by intercepting the style request.
6. Run lint, typecheck, unit tests, browser tests, and production build.
7. Remove dead code, console noise, placeholders, and nonfunctional controls.
8. Document exact local commands, architecture, data freshness, and deferred features.
9. Commit the verified PoC.

### Task 10: Independent final review

**Objective:** Catch requirement drift and implementation defects before delivery.

**Files:**
- Review all changed files and generated artifacts.

**Steps:**
1. Run an independent specification-compliance review against the design document.
2. Run an independent code-quality, accessibility, and responsive-UX review.
3. Fix every valid finding and add regression coverage.
4. Repeat the full verification suite.
5. Confirm a clean Git working tree and report exact commands/results.
