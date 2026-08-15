---
title: Census geocoder rejected an equivalent ordinal address
date: 2026-08-14
category: integration-issues
module: office-anchor-research
problem_type: integration_issue
component: service_object
severity: medium
symptoms:
  - "A valid Census match for 441 Ninth Avenue was rejected as address-mismatch."
  - "The terminal rejection cleared geocode debt and left Peloton without coordinates or a map marker."
root_cause: logic_error
resolution_type: code_fix
tags:
  - census-geocoder
  - address-normalization
  - street-ordinals
  - office-placement
  - geocode-debt
---

# Census geocoder rejected an equivalent ordinal address

## Problem

JOAM's Census Geocoder integration rejected a valid placement for Peloton's researched office address:

- Proposed address: `441 Ninth Avenue, 6th Floor, New York, NY 10001`
- Census match: `441 9TH AVE, NEW YORK, NY, 10001`

The comparison removed floor data and normalized `Avenue` to `ave`, but it did not treat the spelled ordinal `Ninth` and numeric ordinal `9TH` as equivalent. The provider returned a valid result. JOAM rejected that result after receipt.

Address publication remained correct. JOAM had already published the evidence-backed office address without coordinates. The defect affected only optional map placement.

## Symptoms

- Census returned one Manhattan match with longitude `-73.996331655121`, latitude `40.753464598811`, and county FIPS `061`.
- `censusAddressesAgree()` compared the normalized street strings `ninth ave` and `9th ave` and returned `false`.
- `parseCensusPlacement()` converted the failed comparison into `{ status: 'rejected', code: 'address-mismatch' }`.
- `tryGeocodeOfficeAnchor()` treats rejected results as terminal and clears geocode debt.
- Peloton therefore stayed in the unmapped rail despite a valid provider placement.

## What Didn't Work

Street-suffix normalization was not enough:

```text
Ninth Avenue -> ninth ave
9TH AVE      -> 9th ave
```

Treating this as a provider miss also hid the actual defect. A live probe sent all four forms below directly to Census:

```text
441 Ninth Avenue, 6th Floor, New York, NY 10001
441 Ninth Avenue, New York, NY 10001
441 9th Avenue, New York, NY 10001
441 9th Ave, New York, NY 10001
```

Every request returned the same single match, coordinates, and Manhattan county record. Changing the query spelling was unnecessary. The failure was in JOAM's post-response equivalence guard.

The terminal classification then amplified the comparison error. Terminal rejection is correct for a genuine mismatch, but incomplete normalization made the valid match look terminal.

## Solution

Commit `908fc93` added ordinal normalization in `worker/research/census-geocoder.ts`.

Before:

```ts
.split(' ')
.filter(Boolean)
.map((token) => STREET_TOKENS[token] ?? token)
.join(' ')
```

After:

```ts
const ORDINAL_TOKENS: Readonly<Record<string, string>> = {
  first: '1',
  second: '2',
  third: '3',
  // ...
  ninth: '9',
  // ...
  twentieth: '20',
}

return value
  .toLowerCase()
  // Existing punctuation, unit, and whitespace normalization.
  .split(' ')
  .filter(Boolean)
  .map((token) => (
    ORDINAL_TOKENS[token]
    ?? token.replace(/^(\d+)(?:st|nd|rd|th)$/, '$1')
  ))
  .map((token) => STREET_TOKENS[token] ?? token)
  .join(' ')
```

Both provider forms now normalize to the same value:

```text
Ninth Avenue -> 9 ave
9TH AVE      -> 9 ave
```

The regression in `worker/research/census-geocoder.test.ts` uses the exact researched and Census addresses. It verifies the matched status, Manhattan borough, coordinates, and address equivalence.

## Why This Works

The fix models the provider's observed transformation without weakening unrelated checks:

- Spelled ordinals from `first` through `twentieth` normalize to bare numbers.
- Ordinal suffix letters are stripped from numeric tokens, so `9th` becomes `9`.
- Street-type aliases still normalize `Avenue` and `AVE` to `ave`.
- House number, normalized street, and ZIP must still agree.
- NYC coordinate bounds and county FIPS validation remain unchanged.

The current parser recognizes NY context but does not have an isolated state-only negative contract. Do not describe state comparison as strict until that behavior is tested independently.

The live replay then completed the expected downstream path:

- Peloton stored borough `manhattan` and the Census coordinates.
- The Census audit stored matched address `441 9TH AVE, NEW YORK, NY, 10001` and county FIPS `061`.
- Geocode debt cleared.
- Published generation caught up with content generation.
- The public feed changed Peloton from address-only `unanchored` to coordinate-backed `anchored`.
- Browser verification found one Peloton marker and no page errors.

Verification for the fix included:

- Census geocoder tests: 14 passed.
- Backend suite after adding the regression: 17 passed.
- Research orchestration tests: 9 passed.
- TypeScript and lint checks passed.
- A live Census call returned `status: "matched"` with the expected placement.

## Prevention

- Inspect real provider requests and responses before making a semantic guard strict during feature iteration.
- Prove at least one live happy path before classifying provider differences as terminal failures.
- Build normalization rules from observed, safe provider transformations.
- Add each accepted transformation as a narrow regression fixture. Do not replace field-level equivalence with loose string similarity.
- Add isolated mismatch cases for house number, street, state, and ZIP. Retain the existing NYC-bounds and non-NYC-county cases.
- Keep address evidence and map placement independent. A geocode failure must not block an evidence-backed address, and an address without coordinates must not create a marker.

## Related Issues

No related GitHub issue or existing `docs/solutions/` entry was found.

Related project documentation:

- [`docs/plans/2026-08-14-d1-office-anchor-research-hookup.md`](../../plans/2026-08-14-d1-office-anchor-research-hookup.md) defines address-first activation, optional Census placement, retry debt, and publication recovery.
- [`docs/data-sources.md`](../../data-sources.md) is the current provenance contract for separate address evidence and map placement.
- [`docs/superpowers/specs/2026-08-07-scalable-confidence-tiered-employer-anchors-design.md`](../../superpowers/specs/2026-08-07-scalable-confidence-tiered-employer-anchors-design.md) contains the earlier address-normalization doctrine.
- [`docs/research/2026-08-10-google-agent-search-office-lookup-probe.md`](../../research/2026-08-10-google-agent-search-office-lookup-probe.md) records the employer-owned Peloton office candidate used by this regression.
