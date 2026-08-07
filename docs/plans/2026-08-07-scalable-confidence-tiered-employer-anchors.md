# Scalable Confidence-Tiered Employer Anchors Implementation Plan

> **For Hermes:** Implement this plan task-by-task in the current isolated worktree. Do not push, deploy, authenticate, or provision remote resources.

**Goal:** Replace the six-entry handwritten registry with an uncapped generated registry that publishes exact, borough-centroid, and NYC-centroid company anchors and renders more than 20 companies through the real local Worker feed.

**Architecture:** A strict checked-in seed/evidence artifact is transformed into a generated registry JSON artifact. D1 stores that registry independently from board refresh state; refresh producers and consumers read employers from D1. Company/feed contracts carry explicit anchor kind/confidence and nullable exact address. The initial generated artifact contains the six existing exact anchors, corrected NYT/Braze exact anchors, and enough current ATS-backed centroid anchors to exceed 20 without fabricating streets.

**Tech Stack:** TypeScript, Bun, Cloudflare Worker/Vite plugin, D1, KV, Queues, React 19, Google Maps test adapter, Vitest, Playwright.

---

### Task 1: Define anchor-aware shared and registry contracts

**Objective:** Make exact and centroid anchors impossible to confuse while making logos optional.

**Files:**
- Modify: `src/data/types.ts`
- Modify: `src/data/registry/types.ts`
- Modify: `src/data/registry/validation.ts`
- Modify: `src/data/registry/validation.test.ts`
- Modify: `src/data/feed/protocol.ts`
- Modify: `src/data/feed/validation.ts`
- Modify: `src/data/feed/validation.test.ts`

**Steps:**
1. Add `AnchorKind`, `AnchorConfidence`, `CompanyAnchor`, and `AnchorEvidence` types.
2. Replace registry `office` with `anchor`; allow nullable exact address and optional logo.
3. Enforce confidence/kind compatibility: exact uses verified/corroborated/likely and requires address; borough/city centroids use matching confidence and null address.
4. Bump feed schema version and validate exact versus centroid invariants recursively.
5. Update durable tests for all anchor kinds, optional logo, undeclared keys, and invalid combinations.
6. Run focused tests and typecheck.
7. Commit `feat(data): define confidence-tiered company anchors`.

### Task 2: Add deterministic generated-registry artifacts

**Objective:** Replace the handwritten TypeScript registry with a generated JSON artifact and an uncapped generator.

**Files:**
- Create: `data/curation/employer-seeds.json`
- Create: `data/registry/employers.json`
- Create: `data/registry/manifest.json`
- Create: `scripts/curation/generate-employer-registry.ts`
- Create: `scripts/curation/generate-employer-registry.test.ts`
- Modify: `src/data/approved-employer-registry.ts`
- Modify: `scripts/curation/contracts.ts`
- Modify: `scripts/curation/README.md`
- Modify: `package.json`

**Steps:**
1. Define strict seed fields: identity/domain/board, representative role provenance, optional exact evidence, and centroid fallback.
2. Seed at least 22 current board-backed employers: six existing exact anchors, NYT and Braze exact anchors, and ATS-backed borough/city fallback employers from the prior registry plus Figma/Brex/Rent the Runway.
3. Implement deterministic sequence/order, evidence normalization, centroid constants, optional logo carry-through, SHA-256 manifesting, atomic writes, and a minimum-21 acceptance assertion.
4. Generate `data/registry/employers.json` and manifest; import/assert JSON in the registry module instead of a handwritten array.
5. Add random-order determinism, duplicate identity, invalid confidence, and minimum coverage tests.
6. Add `curate:generate-registry` and make `curate:review` validate generated artifacts.
7. Run generation twice and assert byte-identical output.
8. Commit `feat(data): generate an uncapped employer registry`.

### Task 3: Persist the generated registry in D1

**Objective:** Make D1 the runtime registry source independently of board state.

**Files:**
- Create: `migrations/0002_generated_employer_registry.sql`
- Modify: `worker/db/types.ts`
- Modify: `worker/db/repository.ts`
- Modify: `worker/db/repository.test.ts`
- Create: `scripts/bootstrap-registry.ts`
- Modify: `scripts/bootstrap-local.sql`
- Modify: `package.json`

**Steps:**
1. Add `registry_employers` with normalized board and anchor columns plus JSON override fields and a registry-version singleton.
2. Implement fixed-size `replaceEmployerRegistry`, `listRegistryEmployers`, and `getRegistryEmployer` repository operations.
3. Preserve Workers Free D1 query budgets and deterministic sequence ordering for hundreds of rows.
4. Make local bootstrap load the generated registry idempotently after migrations.
5. Test replacement, deletion of stale rows, hundreds-row chunking, exact/centroid round trips, optional logos, and random-order stable reads.
6. Reset local state and prove both migrations/bootstrap pass twice.
7. Commit `feat(worker): persist generated employers in D1`.

### Task 4: Drive refresh production and consumption from D1

**Objective:** Remove compile-time registry coupling from Worker fetch, Queue, and scheduled paths.

**Files:**
- Modify: `worker/index.ts`
- Modify: `worker/refresh/run.ts`
- Modify: `worker/refresh/consumer.ts`
- Modify: `worker/refresh/fetch-board.ts`
- Modify: `worker/feed/routes.ts`
- Modify: `worker/refresh/consumer.test.ts`
- Modify: `worker/feed/routes.test.ts`
- Modify: `worker/integration/local-worker.test.ts`

**Steps:**
1. Change refresh creation to read current employers from D1 and create board runs from those rows.
2. Change each Queue consumer to load and strictly validate its employer from D1 by company ID.
3. Remove registry dependencies from request, scheduled, queue, and feed handlers.
4. Preserve board identity fencing, location/role overrides, retries, last-good state, and sanitized errors.
5. Test registry replacement between runs, deleted-employer messages, hundreds of queued employers, and D1 sequence ordering.
6. Commit `refactor(worker): drive refreshes from the D1 registry`.

### Task 5: Publish anchor metadata through D1 and NDJSON

**Objective:** Carry exact/centroid semantics to the browser without raw evidence documents.

**Files:**
- Modify: `migrations/0002_generated_employer_registry.sql`
- Modify: `worker/db/repository.ts`
- Modify: `worker/db/types.ts`
- Modify: `worker/feed/publish.ts`
- Modify: `worker/feed/cold-stream.ts`
- Modify: `src/data/worker-client/data-source.ts`
- Modify corresponding tests.

**Steps:**
1. Join publishable jobs to `registry_employers`, not duplicated office fields in `board_state`.
2. Emit anchor kind/confidence/label/address/borough/evidence date and optional logo path.
3. Reject street addresses on centroid envelopes and missing addresses on exact envelopes.
4. Preserve progressive streaming, continuation, retained-company state, and deterministic ordering.
5. Test mixed exact/borough/city feeds and malformed cross-kind fields.
6. Commit `feat(worker): publish confidence-tiered anchors`.

### Task 6: Render exact and centroid anchors honestly

**Objective:** Keep the current dense identity UX while removing false exact-location cues for centroids.

**Files:**
- Modify: `src/components/jobs/company-group-header.tsx`
- Modify: `src/components/jobs/desktop-job-detail-panel.tsx`
- Modify: `src/components/layout/mobile-workspace.tsx`
- Modify: `src/components/map/job-map.tsx`
- Modify: `src/components/map/company-marker.tsx`
- Modify: `src/components/map/company-location-point.tsx`
- Modify: `src/test/fixtures/job-dataset.ts`
- Modify/add component and map tests.

**Steps:**
1. Show exact addresses only for exact anchors; show borough or `New York City` labels for centroids.
2. Render exact inert dots only for exact anchors.
3. Keep centroid identity markers, stacks, counts, keyboard order, and list synchronization unchanged.
4. Make missing logos render monograms without failed image requests.
5. Add mixed-anchor accessible-name, exact-dot absence, focus, geometry, and 320px contracts.
6. Commit `feat(map): distinguish exact and centroid company anchors`.

### Task 7: Expand real local acceptance beyond 20 companies

**Objective:** Prove the generated registry and Worker runtime deliver the product outcome.

**Files:**
- Modify: `worker/integration/runtime.ts`
- Modify: `scripts/smoke-local-worker.ts`
- Modify: `e2e/job-map.spec.ts`
- Modify: `scripts/check-production-bundle.ts`
- Modify: `README.md`
- Modify: `docs/data-sources.md`

**Steps:**
1. Seed the controlled smoke with at least 22 mixed-anchor employers and one eligible job each.
2. Require progressive arrival and final rendering of more than 20 distinct companies through the real local Worker/UI.
3. Assert no external browser requests, no anonymous marker clusters, and no exact dots for centroid records.
4. Update provenance docs to explain confidence tiers and role-versus-anchor semantics.
5. Ensure production bundle scans still reject fixtures and provider endpoints.
6. Commit `test: require expanded generated registry coverage`.

### Task 8: Final verification and delivery

**Objective:** Verify the complete generated-registry architecture and leave a clean reviewed branch.

**Steps:**
1. Run registry generation twice and compare SHA-256 outputs.
2. Reset local D1 state; apply migrations and bootstrap twice.
3. Run offline and live curation review.
4. Run `bun run worker:types:check`.
5. Run `bun run test`.
6. Run `bun run lint`.
7. Run `bun run typecheck`.
8. Run `bun run build` and production bundle scan.
9. Run `bun run test:local-worker`.
10. Run `bun run test:e2e` and axe checks.
11. Run `bun run worker:dry-run`.
12. Inspect screenshots, process state, branch diff, and repository status.
13. Commit any deterministic artifacts or screenshot changes required by the verified behavior; do not push or deploy.
