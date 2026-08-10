# Persisted Likely Office Anchors Implementation Plan

**Goal:** Save the first credible exact NYC office address into canonical employer seeds, skip it forever on automatic reruns, remove obsolete address/logo candidate gates, and backfill the current centroid registry.

**Architecture:** `employer-seeds.json` is the only durable anchor cache. A small atomic apply command consumes disposable discoveries and changes centroid anchors to `exact / likely`. The candidate artifact returns to employer/board discovery only. Runtime components continue reading the generated registry.

---

## Task 1: Add the first-hit persistent address command

**Files**
- Create: `scripts/curation/apply-office-addresses.ts`
- Create: `scripts/curation/apply-office-addresses.test.ts`
- Modify: `package.json`

**Behavior**

- Export a pure `applyOfficeAddresses(seedFile, discoveryFile)` transformation plus a CLI wrapper.
- Strictly accept `{schemaVersion:1, foundOn, addresses}`.
- Validate all discoveries before writing anything.
- Require a known unique ID, NYC coordinates/borough, trimmed address/label, and HTTPS source URL.
- Skip any seed whose current anchor is already exact.
- Convert only centroids to `exact / likely` with one `office-address` evidence record.
- Write `employer-seeds.json` atomically once.
- No `--force`, replace, refresh, or network behavior.
- Print deterministic JSON counts.

**Focused tests**

1. Applies one centroid and preserves unrelated seed bytes semantically.
2. Skips a stored exact anchor and never replaces its fields.
3. Rerunning the same discovery is idempotent.
4. One malformed/unknown record prevents every write.
5. Duplicate discovery IDs fail.

**Verification**

```bash
bunx vitest run scripts/curation/apply-office-addresses.test.ts
bunx oxlint scripts/curation/apply-office-addresses.ts scripts/curation/apply-office-addresses.test.ts
bun run typecheck
```

**Commit:** `feat: persist first-hit office addresses`

---

## Task 2: Remove stale candidate address and logo gates

**Files**
- Modify: `scripts/curation/contracts.ts`
- Modify: `scripts/curation/contracts.test.ts`
- Modify: `data/curation/candidates.json`
- Modify: `data/curation/manifest.json`
- Modify: `scripts/curation/README.md`

**Behavior**

- Candidate records retain employer identity, board, current representative role, aliases, status, and reasons.
- Remove duplicate `officeAddress`, `addressEvidenceNeedle`, and `evidenceUrls` fields.
- Candidate reasons become only `board-unverified` and `no-current-eligible-role`.
- Approved candidates require provider, board ID, representative role, and no rejection reasons—not address, coordinates, or logo.
- Replace the manifest's all-true office/logo policy with explicit board/role requirements plus `anchorSource: employer-seeds` and `logoPolicy: optional`.
- Remove office nomination-source policy data from the candidate manifest. Office discovery now terminates in employer seeds.
- Recalculate the candidate digest.
- Document seeds as the sole persisted anchor record and the apply command as skip-existing.

**Focused tests**

- Approved candidate without address/logo fields passes.
- Missing board/role still fails approval.
- Old address/logo fields are rejected as undeclared.
- Manifest accepts only the simplified policy.

**Verification**

```bash
bunx vitest run scripts/curation/contracts.test.ts
bun scripts/curation/review-candidates.ts
```

**Commit:** `refactor: remove obsolete office approval gates`

---

## Task 3: Label likely anchors honestly

**Files**
- Modify: `src/data/company-anchor.ts`
- Modify: `src/components/jobs/desktop-job-detail-panel.tsx`
- Modify: `src/components/jobs/job-detail-sheet.tsx`
- Modify: `src/components/jobs/jobs.test.tsx`

**Behavior**

- Add one helper returning `Likely Office Address`, `Office Address`, or `Location` from anchor kind/confidence.
- Use it in both desktop and mobile metadata.
- Do not add badges, explanatory paragraphs, or new map marker variants.

**Verification**

```bash
bunx vitest run src/components/jobs/jobs.test.tsx
bun run typecheck
```

**Commit:** `feat: label likely office anchors`

---

## Task 4: Backfill current centroid employers

**Files**
- Modify: `data/curation/employer-seeds.json` through the apply command
- Modify: `data/registry/employers.json` through the generator
- Modify: `data/registry/manifest.json` through the generator
- Add no checked-in discovery cache

**Process**

1. Research current centroid employers once.
2. Put accepted discoveries in `.curation/office-addresses-2026-08-09.json`.
3. Apply the file through `bun run curate:apply-office-addresses -- --input ...`.
4. Run it a second time and require `applied: 0` with all accepted entries skipped.
5. Generate the registry.
6. Report unresolved companies rather than accepting obvious name collisions or registered-agent addresses.

**Acceptance**

- Every accepted address is persisted in employer seeds as `exact / likely`.
- Existing eight exact anchors remain unchanged.
- Exact-anchor count increases materially from eight.
- No logo or second-source requirement blocks an otherwise plausible address.

**Commit:** `data: backfill likely NYC office anchors`

---

## Task 5: Quick integrated verification

```bash
bun run curate:generate-registry
bun scripts/curation/review-candidates.ts
bun run test:run
bun run typecheck
bun run lint
git diff --check
git status --short --branch
```

Also bootstrap the generated registry into local D1 and confirm `/api/jobs/feed` publishes the new exact/likely anchors. Browser geometry is outside this data-policy pass.
