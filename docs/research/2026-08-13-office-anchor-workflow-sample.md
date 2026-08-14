# Office Anchor Workflow Sample

**Date:** 2026-08-13

**Status:** Development evidence only. This report does not claim production readiness.

## Aggregate

```json
{
  "total": 1,
  "completed": 1,
  "outcomes": {
    "blocked": 1
  },
  "google": {
    "skipped": 1
  },
  "geoclient": {
    "skipped": 1
  },
  "quality": {
    "addressMatches": 0,
    "addressMismatches": 0,
    "unexpectedCandidates": 0,
    "falseCandidateRate": null,
    "boroughAgreements": 0,
    "boroughDisagreements": 0,
    "geoclientWithin100Meters": 0
  }
}
```

## Cases

Case | Expected class | Workflow | Outcome | Reason | Expected address | Address | Address match | Evidence | Source domains | Google | Geoclient | Searches | Fetches | Model steps | Input tokens | Output tokens | Estimated cost USD | Borough agreement | Coordinate distance m | Wall ms | Failure
--- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---
control-airtable | candidate | complete | blocked | provider-unavailable | 114 Crosby Street, New York, NY 10012 |  | not-reported | 0 |  | skipped:not-a-candidate | skipped:not-a-candidate | 2 | 1 | 4 | 4660 | 171 | not-reported | not-reported | not-reported | 13547 | none

## Evidence diagnostics

Case | Title | URL | Fetch | Failure | Bytes
--- | --- | --- | --- | --- | ---
control-airtable | Security at Airtable Prioritizing the Protection | https://static.airtable.com/sandbox/1j9UbmmoSaoMNusVps3ib3.pdf | not-fetched | not-reported | not-reported
control-airtable | 799 Broadway, New York, NY, Class A Office Building \| Office space for lease in Manhattan, NYC commercial sales, rentals. | https://www.retail-officespace.com/listings/office-space/799-broadway/ | not-fetched | not-reported | not-reported
control-airtable | Airtable Corporate Headquarters, Office Locations and Addresses \| Craft.co | https://craft.co/airtable/locations | failed | provider-error | not-reported

## Search diagnostics

Case | Sequence | Query | Status | Results
--- | --- | --- | --- | ---
control-airtable | 1 | site:airtable.com New York office address Airtable | ok | 1
control-airtable | 2 | Airtable New York office address 799 Broadway | ok | 2

## Notes

- The Agent disables AI Gateway payload log collection on each model request. The harness does not change the gateway-wide setting.
- Estimated cost is not reported because the local Workflow status does not expose AI Gateway billing data.
- Missing provider credentials appear as `missing-credential`.
- Raw provider responses are not included.
