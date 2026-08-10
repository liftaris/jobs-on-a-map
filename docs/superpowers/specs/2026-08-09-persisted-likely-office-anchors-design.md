# Persisted Likely Office Anchors Design

**Date:** 2026-08-09
**Status:** Approved
**Repository:** `/home/kaio/Dev/job-on-a-map`

## Goal

Replace JOAM's stale office-proof and logo gates with a simple best-known-anchor workflow. A first credible NYC street address is accepted as `exact / likely`, written into the canonical employer seed, and never searched again automatically.

## Product truth

- A company anchor is a best-known office location for map discovery.
- It is not proof that every posting, team, or employee is assigned there.
- `verified`, `corroborated`, and `likely` exact anchors all render the exact point and address-dependent media.
- Centroids remain only when no plausible exact address has been saved.
- Logos are optional and never gate employer or anchor publication.

## Canonical persistence

`data/curation/employer-seeds.json` remains the single source of truth.

An exact anchor already stored there is a cache hit. Discovery and application commands skip it unconditionally. They do not re-query, re-rank, refresh, or silently replace it. Correcting a stale or wrong address requires an explicit human edit to that seed.

No second address cache, runtime lookup table, browser storage entry, or D1 discovery state is added.

## Discovery input

Address research produces a temporary JSON file outside the checked-in data tree, normally under `.curation/`:

```json
{
  "schemaVersion": 1,
  "foundOn": "2026-08-09",
  "addresses": [
    {
      "id": "example-company",
      "label": "Likely New York office",
      "address": "123 Example Street, New York, NY 10001",
      "borough": "manhattan",
      "latitude": 40.75,
      "longitude": -73.99,
      "sourceUrl": "https://example.com/source"
    }
  ]
}
```

The input is disposable. The seed becomes the durable record after application.

## Application command

Add `curate:apply-office-addresses` backed by `scripts/curation/apply-office-addresses.ts`.

For each discovery:

1. Require a known company ID.
2. If the seed already has `anchor.kind === "exact"`, report `skippedExisting` and make no change.
3. Otherwise validate one non-empty address, one HTTPS source URL, a supported borough, and coordinates inside the existing NYC bounds.
4. Replace the centroid with:
   - `kind: "exact"`;
   - `confidence: "likely"`;
   - the supplied label/address/borough/coordinates;
   - one evidence record with `kind: "office-address"` and `verifiedAt: foundOn`;
   - `reviewedAt: foundOn`.
5. Atomically overwrite `employer-seeds.json` once after all records pass validation.
6. Print applied, skipped-existing, and unresolved counts.

The command has no force/replace flag. It is intentionally incapable of automatically replacing a saved exact anchor.

## Simplified curation contract

The old checked-in candidate artifact is employer/board discovery evidence, not an office approval queue.

Remove these as candidate approval gates:

- employer-owned exact address;
- office evidence needle;
- local employer logo;
- reviewed coordinates.

Candidate approval requires only:

- a supported anonymous board;
- a current eligible NYC role;
- resolved employer identity.

Address and logo state live only in `employer-seeds.json`. The registry generator remains a deterministic validator/writer and performs no network lookup.

## Detail labels

Use confidence-aware address copy:

- `Office Address` for `verified` and `corroborated`;
- `Likely Office Address` for `likely`;
- `Location` for centroid anchors.

This is the only additional user-facing confidence treatment.

## Backfill policy

Run one bounded research pass for current centroid companies. Accept a Places or public-web result when it plausibly identifies the company and NYC street address. Save strong first hits immediately through the application command. Keep a centroid only for no-result, obvious name collision, clearly administrative/registered-agent address, or material conflict.

The pass is allowed to be incomplete; unresolved companies are reported rather than filled with an unrelated nearby Place.

## Verification

Initial scope:

- focused tests prove centroid application, exact-anchor skip, all-or-nothing validation, and idempotent rerun;
- candidate contracts no longer require address/logo fields;
- registry generation remains deterministic;
- exact-count increases after backfill;
- existing exact anchors are byte-identical before and after application;
- focused detail tests prove `Likely Office Address`;
- typecheck, lint, standard tests, and local registry bootstrap pass.

Broad map geometry and media-provider verification remain separate from this data-policy change.
