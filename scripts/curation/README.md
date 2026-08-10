# JOAM local curation

These scripts build a dated candidate universe and deterministically generate the production registry. The current generated artifact contains 37 supported employers and has no legacy 20-company ceiling.

## Candidate approval

The candidate artifact is limited to employer discovery. Approval requires:

1. A resolved employer identity.
2. A current anonymous Greenhouse, Ashby, or Lever board supported by the Worker adapters.
3. At least one current five-borough role that passes the versioned technical-role classifier.

Candidate approval does not approve an anchor or logo. Canonical provider job URLs are retained as representative-role evidence; descriptions, raw payloads, application forms, and inferred compensation are not.

## Persisted anchor workflow

`data/curation/employer-seeds.json` is the sole canonical editable source for employer anchors. Generated registry artifacts contain derived copies. For a seed that still uses a centroid, research stops at the first plausible exact NYC office result and records it in a temporary input under `.curation/`, for example `.curation/office-addresses-2026-08-09.json`. Apply it with:

```bash
bun run curate:apply-office-addresses -- --input .curation/office-addresses-2026-08-09.json
```

The command validates the complete input, then atomically changes accepted centroid anchors to `exact / likely`. Seeds that already have an exact anchor are skipped: automatic runs do not re-search or replace them. No second-source or logo gate blocks a plausible result. Ambiguous or missing results remain centroids rather than receiving a synthesized street address. The ignored `.curation` input is not deleted automatically and may be removed after a successful apply.

An anchor never proves that a role is assigned to that point. Exact anchors retain their source evidence and confidence; centroids carry no street address.

## Commands

### Generate the registry

```bash
bun run curate:generate-registry
```

This strictly validates `data/curation/employer-seeds.json`, assigns deterministic sequences, requires at least 21 employers, and atomically writes `data/registry/employers.json` plus its digest manifest.

### Validate the checked-in review

```bash
bun scripts/curation/review-candidates.ts
```

This checks generated-registry digests, count, anchor invariants, representative-role evidence, and optional local logo assets without network access.

Re-run public board and employer-evidence checks explicitly:

```bash
bun scripts/curation/review-candidates.ts --live
```

A live failure exits nonzero. Before release, a board or current-role failure may demote the candidate; an exact-anchor evidence failure downgrades or clears only that anchor. The command does not mutate candidate or anchor state automatically.

### Bounded Common Crawl ATS discovery

```bash
bun scripts/curation/discover-common-crawl.ts \
  --collection CC-MAIN-2026-30 \
  --max-pages 1 \
  --max-rows 5000 \
  --run-date 2026-08-07 \
  --output .curation/common-crawl-tenants.json
```

The output contains only Greenhouse/Ashby provider and tenant identifiers plus canonical digests. Query strings, fragments, credentials, and source URLs are not persisted. Lever candidates enter review only through an exact employer-owned careers link. The pinned per-provider run yielded 2,196 distinct tenant candidates; it is not a verified registry.

### DOL LCA discovery

Download the exact files recorded in `data/curation/manifest.json`, verify their SHA-256 digests, then run:

```bash
bun scripts/curation/discover-dol.ts \
  --disclosure .curation/raw/LCA_Disclosure_Data_FY2025_Q1.xlsx \
  --worksite .curation/raw/LCA_Worksites_FY2025_Q1.xlsx \
  --disclosure .curation/raw/LCA_Disclosure_Data_FY2025_Q2.xlsx \
  --worksite .curation/raw/LCA_Worksites_FY2025_Q2.xlsx \
  --disclosure .curation/raw/LCA_Disclosure_Data_FY2025_Q3.xlsx \
  --worksite .curation/raw/LCA_Worksites_FY2025_Q3.xlsx \
  --disclosure .curation/raw/LCA_Disclosure_Data_FY2025_Q4.xlsx \
  --worksite .curation/raw/LCA_Worksites_FY2025_Q4.xlsx \
  --run-date 2026-08-07 \
  --output .curation/dol-nyc-technical-employers.json
```

The standard-library XLSX reader joins each complete disclosure/worksite pair by `CASE_NUMBER`, selects certified cases with NYC worksites and SOC prefixes `15-` or `17-`, deduplicates cases, and emits employer/secondary-entity names only. The pinned annual union yielded 4,296 employer candidates across 14,978 eligible cases. It does not emit worker data, addresses, wages, application details, or raw rows.

## Checked-in artifacts

- `data/curation/candidates.json`: employer identity, supported-board, and current representative-role review only; it does not approve anchors or logos.
- `data/curation/manifest.json`: pinned discovery source URLs, sizes, digests, parser/rule versions, approval policy, and limitations.
- `data/curation/employer-seeds.json`: the sole canonical persisted anchor source plus strict board, representative-role, evidence, and optional logo inputs.
- `data/registry/employers.json`: deterministic generated 37-employer production registry.
- `data/registry/manifest.json`: minimum count and SHA-256 integrity metadata.
- `src/data/approved-employer-registry.ts`: strict generated-artifact import boundary.
- `public/logos/`: optional reviewed employer-owned assets; missing logos use monograms.

Candidate status is time-scoped. Re-run live checks before release or after changing the registry.
