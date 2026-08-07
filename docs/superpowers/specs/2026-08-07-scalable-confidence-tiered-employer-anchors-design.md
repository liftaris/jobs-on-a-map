# Scalable Confidence-Tiered Employer Anchors Design

**Date:** 2026-08-07
**Status:** Approved design
**Supersedes:** The employer-owned exact-address-only publication gate in `2026-08-06-expanded-employer-worker-feed-design.md`

## Objective

Scale JOAM from a manually approved six-employer registry to an uncapped generated employer registry. Publish every supported employer with a current eligible NYC role when the pipeline can establish either a best-known exact office address or an explicitly labeled borough/NYC centroid fallback.

A map coordinate is a curated company anchor. It is not proof that each posting is assigned to that office, that employees attend it, or that the role is non-remote. The canonical provider posting remains authoritative.

## Success Criteria

1. A fresh deterministic local run publishes more than 20 distinct companies to the Worker feed and renders them on the map.
2. No fixed company-count ceiling exists in discovery, registry generation, D1 persistence, Queue scheduling, feed publication, client validation, or marker layout.
3. Every published employer has:
   - a supported anonymous Greenhouse, Ashby, or Lever board;
   - at least one current role that passes the versioned NYC location and technical-role classifiers;
   - an anchor with explicit kind, confidence, provenance, and evidence date;
   - a stable company identity and canonical provider job URLs.
4. Exact, borough-centroid, and city-centroid anchors cannot be confused in data, validation, map rendering, or user-facing labels.
5. Candidate applications, job descriptions, contact details, raw provider payloads, and inferred compensation remain excluded.

## Publication Policy

### Anchor kinds

- `exact`: A street-level best-known company office address with geocoded coordinates.
- `borough-centroid`: A reviewed borough centroid used when the eligible posting names a specific borough but no credible exact address is available.
- `city-centroid`: A reviewed NYC centroid used when the posting establishes New York City but neither an exact address nor a borough is supportable.

Centroids are factual geographic fallbacks, not fabricated offices. They use labels such as `Brooklyn` or `New York City`, never a street address.

### Exact-address confidence

- `verified`: An employer-owned office, contact, careers, legal, privacy, terms, or corporate page supplies the exact address.
- `corroborated`: Two independent credible public sources resolve the same employer entity to the same normalized exact address. Eligible sources include current regulatory/entity records, public filings, official government datasets, established company directories, and employer-authored profiles hosted by a third party. A geocoder is not an independent address source.
- `likely`: One credible public exact-address source matches the employer's legal name or domain and the employer has a current eligible NYC posting.

The pipeline publishes all three exact confidence levels. It records the evidence used and may upgrade or downgrade confidence on regeneration.

### Centroid confidence

- `borough`: The accepted posting location explicitly resolves to one NYC borough.
- `city`: The accepted posting location resolves to New York City but not a specific borough.

Centroid publication requires no office-address claim. The posting's location decision is the provenance.

### Rejection conditions

Do not publish when:

- the board is unavailable, private, blocked, or unsupported;
- no current posting passes both the NYC and role classifiers;
- employer entity/domain resolution is ambiguous;
- the only location evidence is New York State, metro area, Long Island, remote-New-York, or another excluded label;
- a source conflicts with the selected employer identity;
- canonical job URLs fail reviewed provider/employer-host validation.

## Generated Registry

The handwritten `ApprovedEmployer[]` array becomes a generated, strictly validated JSON artifact. The artifact is deterministic for a pinned discovery/evidence run and may contain hundreds or thousands of employers.

Each record contains:

```ts
type GeneratedEmployer = {
  sequence: number
  id: string
  name: string
  domain: string
  board: BoardConfig & {
    sourceUrl: string
    verifiedAt: string
  }
  anchor: {
    kind: 'exact' | 'borough-centroid' | 'city-centroid'
    confidence: 'verified' | 'corroborated' | 'likely' | 'borough' | 'city'
    label: string
    address: string | null
    borough: Borough | null
    latitude: number
    longitude: number
    evidence: AnchorEvidence[]
    reviewedAt: string
  }
  representativeRole: {
    providerJobId: string
    title: string
    location: string
    url: string
    roleFamily: RoleFamily
    ruleId: string
    ruleVersion: string
  }
  logo?: {
    path: string
    sourceUrl: string
    sha256: string
    mediaType: 'image/png' | 'image/x-icon'
    width: number
    height: number
    verifiedAt: string
  }
}
```

Logos are optional and never block publication. Missing or invalid images use the existing deterministic company monogram fallback. Logo acquisition remains employer-domain-only and stores no tracking URLs.

## Evidence and Entity Resolution

### Candidate inputs

- pinned per-provider Common Crawl Greenhouse/Ashby tenant discovery;
- exact employer-owned Lever careers links;
- DOL LCA employer/worksite nominations;
- the prior curated company/domain registry;
- NYC/NYS government business datasets;
- GLEIF, SEC, and other public entity records;
- employer pages and established company-directory profiles;
- manually supplied candidates using the same schema.

### Entity key

Resolve candidates to `(normalized company name, registrable domain, provider, board identifier)`. Alias tables handle rebrands such as Harry's to Mammoth Brands. Do not merge solely on a similar display name.

### Address normalization and agreement

Normalize unit syntax, directionals, street suffixes, ZIP codes, punctuation, and `Avenue of the Americas`/`6th Avenue` equivalents before comparing evidence. Preserve original source text alongside the normalized address hash.

Exact-address confidence is computed from deterministic source classes and agreement rules, not an opaque model score. Conflicting exact addresses remain separate evidence candidates; deterministic precedence chooses the current NYC office candidate or falls back to a centroid.

### Coordinates

Use source-provided coordinates when they belong to the selected evidence record. Otherwise geocode the normalized address through an approved bounded geocoder adapter and record the provider, query hash, capture date, and returned normalized address. Coordinates must fall inside broad NYC bounds. Borough and city centroid constants are checked in and versioned.

## Curation Pipeline

One command performs the reproducible pipeline:

1. Verify pinned source sizes, hashes, collection IDs, parser versions, and rule versions.
2. Discover and deduplicate ATS tenants per provider.
3. Fetch each supported board with bounded concurrency and provider backoff.
4. Keep employers with at least one current eligible NYC role.
5. Resolve employer identity and domain.
6. Gather and normalize address evidence.
7. Select an exact anchor and confidence when possible; otherwise select a borough or city centroid from the accepted role location.
8. Optionally acquire and verify a local logo.
9. Emit the generated registry, evidence ledger, summary manifest, and machine-readable pending/rejection report atomically.
10. Fail if the output has duplicate identities, invalid canonical URLs, unsupported fields, impossible coordinates, unstable ordering, or fewer than 21 published employers in the acceptance fixture/run.

Discovery and publication counts remain separate in reports. The generated registry is publishable output; raw discovery candidates are not.

## Worker and Persistence Changes

- Bootstrap D1 from the generated registry rather than a handwritten TypeScript array.
- Query refreshable boards from D1 so Queue scheduling is not coupled to a compile-time list.
- Keep fixed-size D1 JSON batches and one Queue message per employer.
- Preserve token-fenced claims, last-good board state, deterministic feed ordering, and atomic KV/D1 publication.
- Store anchor kind, confidence, label, nullable exact address, borough, coordinates, provenance summary, and evidence date on the company row.
- Continue excluding raw evidence documents and provider payloads from D1 and the browser feed.

Address evidence is regenerated on a slower curation cadence. Job inventory refresh remains scheduled independently. A temporary evidence-source failure does not erase a last-good anchor; a successful registry regeneration may downgrade it to an explicit centroid.

## Feed and Client Contract

Published companies add:

```ts
anchorKind: 'exact' | 'borough-centroid' | 'city-centroid'
anchorConfidence: 'verified' | 'corroborated' | 'likely' | 'borough' | 'city'
anchorLabel: string
anchorAddress: string | null
anchorBorough: Borough | null
anchorEvidenceDate: string
```

The feed never claims that an anchor is the posting's assigned worksite. Job location provenance remains attached to each job independently.

## Map and UI Behavior

- All anchor kinds participate in filtering, grouping, identity stacks, keyboard navigation, and collision layout.
- Exact anchors retain the inert exact-location dot.
- Borough and city centroids omit the exact-location dot because no street point is claimed.
- Exact details show `Office Address` with the normalized street address.
- Centroid details show `Brooklyn`, another borough, or `New York City`; they do not synthesize an address.
- Confidence metadata remains available to diagnostics and accessible descriptions but does not add badge clutter to the primary result rail.
- Related listings remain same-company NYC roles attached to the same company anchor, not claims of co-location.

## Failure Handling

- Board failure: preserve last-good jobs and record a sanitized failure.
- Evidence failure during regeneration: retain last-good exact anchor for the failed run; do not silently replace it from partial evidence.
- Conflicting addresses: choose by deterministic source precedence/agreement or fall back to centroid.
- Geocoder failure: fall back to borough/city centroid if posting evidence supports it.
- Missing logo: publish with monogram.
- Oversized source or malformed record: reject that source/run without replacing the last-good generated registry.

## Testing

### Pure and contract tests

- deterministic entity resolution under randomized input order;
- address normalization/equivalence and conflict handling;
- confidence-tier selection;
- exact-to-centroid fallback;
- exact schemas rejecting undeclared/raw fields;
- no fixed registry-size assumptions;
- generated registry has at least 21 distinct employers in the acceptance corpus.

### Worker tests

- bootstrap hundreds of generated employers in fixed-size D1 batches;
- Queue scheduling reads D1 rather than a static list;
- mixed exact/centroid companies publish and stream progressively;
- last-good jobs and anchors survive partial failures;
- feed validation rejects address claims on centroid records.

### Browser tests

- more than 20 company identities render without anonymous clusters;
- exact dots render only for exact anchors;
- centroid markers remain accessible and correctly labeled;
- visible-only keyboard navigation and focus restoration hold at expanded density;
- desktop, mobile, 320px, and axe gates remain clean;
- standard tests block all external provider, Google, Cloudflare, evidence, and geocoder traffic.

### Local acceptance smoke

Fresh isolated state must run migration, generated-registry bootstrap, controlled Queue ingestion, progressive feed rendering, and warm-feed publication through the real local Worker. It must observe more than 20 rendered companies and zero outbound browser traffic.

## Non-Goals

- Claiming a role is assigned to the anchor address.
- Inferring office attendance, hybrid policy, commute, salary, experience, or benefits.
- Persisting descriptions, application payloads, contact people, or applicant data.
- Adding paid aggregators, authentication, remote deployment, or commute routing.
- Displaying confidence badges as visual clutter in the primary interface.
