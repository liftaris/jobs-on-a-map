# Glassy Sidebar Lo-fi Refactor Implementation Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Move JOAM's result/detail rail toward the approved Excalidraw hierarchy with a light Slate glass shell, company groups, flat role rows, and architectural 3D preview seams.

**Architecture:** Keep the existing desktop grid, selection state, Google map, Street View, and mobile compositions. Refactor only the desktop rail's semantic structure and shared job-row presentation: `DesktopWorkspace` owns glass material, `JobList` owns company surfaces, `JobCard` becomes a flat role row, and `DesktopJobDetailPanel` adopts the same material with the preview immediately below company identity.

**Tech Stack:** React 19, TypeScript, Tailwind v4, shadcn/ui, Vitest/Testing Library, Playwright, axe.

---

### Task 1: Lock the grouped-row and detail hierarchy contracts

**Objective:** Replace card-shaped test assumptions with durable company-group, role-row, glass-material, and detail-order contracts.

**Files:**
- Modify: `src/components/jobs/jobs.test.tsx`
- Modify: `e2e/job-map.spec.ts`

**Steps:**
1. Add component assertions for a named company group, its matching count, and flat `[data-job-row]` role surfaces.
2. Assert the row title and non-interactive row surface select details while the canonical source link does not.
3. Assert the expanded preview follows company identity and precedes the job title in desktop detail DOM order.
4. Replace the browser test's `[data-slot="card"]` geometry assumptions with `[data-company-group]` and `[data-job-row]` contracts.
5. Add desktop rail computed-style checks for an approximately 80%-opaque background and non-`none` backdrop blur.
6. Run `NODE_ENV=test bunx vitest run src/components/jobs/jobs.test.tsx` and confirm the new assertions fail before implementation.

### Task 2: Build the glass rail and grouped company results

**Objective:** Make the rail the material surface and company groups the primary visual containers.

**Files:**
- Modify: `src/components/layout/desktop-workspace.tsx`
- Modify: `src/components/jobs/job-list.tsx`
- Modify: `src/components/jobs/company-focus-banner.tsx`
- Modify: `src/components/jobs/job-card.tsx`

**Steps:**
1. Apply `bg-background/80`, `backdrop-blur-xl`, semantic border, and restrained right-edge shadow to the desktop `aside`; keep it a separate grid column.
2. Render each company as a single named `[data-company-group]` section with one compact identity header and matching count.
3. Substitute the focused group's normal header with `CompanyFocusBanner` inside the same group surface rather than rendering a separate Alert above the group.
4. Rewrite `JobCard` as a semantic `[data-job-row]` article with title, posting age, source location, office-anchor label, canonical link, and detail action; remove repeated company avatar/domain/address content.
5. Preserve row click, keyboard title activation, canonical-link isolation, pointer/focus highlight ownership, reduced-motion behavior, and content visibility.
6. Run the focused component tests until green.

### Task 3: Recompose desktop detail and related listings

**Objective:** Match the lo-fi expanded hierarchy using the same translucent rail material.

**Files:**
- Modify: `src/components/jobs/desktop-job-detail-panel.tsx`
- Modify: `src/components/jobs/related-job-list.tsx`
- Test: `src/components/jobs/jobs.test.tsx`

**Steps:**
1. Make the detail scroll surface transparent and remove the opaque paper-card switch.
2. Order the content as back action, company identity, expanded 16:9 preview, job title/source badges, metadata, provenance note, canonical action, related rows, and capture date.
3. Use compact section labels, dividers, and light semantic surfaces rather than nested cards.
4. Rewrite related jobs as divider-separated full-width rows with title, location, publication date, and chevron.
5. Preserve related-job selection and back-focus restoration.
6. Run the focused component and app tests until green.

### Task 4: Verify responsive geometry, accessibility, and visual output

**Objective:** Prove the refactor preserves product behavior and renders coherently at desktop and narrow mobile widths.

**Files:**
- Modify only if verification finds a defect: files changed in Tasks 1-3
- Refresh: `artifacts/joam-desktop.png`
- Refresh: `artifacts/joam-detail.png`
- Refresh if shared mobile row styling changes: `artifacts/joam-mobile.png`

**Steps:**
1. Run `NODE_ENV=test bun run test:run`.
2. Run `bun run lint`, `bun run typecheck`, and `bun run build`.
3. Run `bun run test:e2e` and verify company grouping, glass rail styles, one-renderer lifecycle, focus restoration, 320px overflow, and axe serious/critical checks.
4. Inspect fresh desktop result/detail screenshots for clipping, contrast, nested chrome, and accidental dark-mode remnants.
5. Confirm mobile has no 3D preview and no horizontal overflow.
6. Review `git diff --check` and the final diff for unsupported copy or stale card-specific tests.

### Task 5: Commit the completed refactor

**Objective:** Save the verified UI refactor as one coherent product change.

**Files:**
- Stage only the source, tests, and refreshed deterministic artifacts changed by this plan.

**Steps:**
1. Run the complete verification commands again if any post-verification edits were made.
2. Commit with `feat: align job rail with lo-fi hierarchy`.
3. Confirm the working tree is clean and report the commit SHA.
