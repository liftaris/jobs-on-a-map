# Office Anchor Workflow Sample

**Date:** 2026-08-13

**Status:** Development evidence only. This report does not claim production readiness.

## Aggregate

```json
{
  "total": 1,
  "completed": 1,
  "outcomes": {
    "budget-exhausted": 1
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

Case | Expected class | Workflow | Outcome | Expected address | Address | Address match | Evidence | Source domains | Google | Geoclient | Searches | Fetches | Model steps | Input tokens | Output tokens | Estimated cost USD | Borough agreement | Coordinate distance m | Wall ms | Failure
--- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---
control-airtable | candidate | complete | budget-exhausted | 114 Crosby Street, New York, NY 10012 |  | not-reported | 0 |  | skipped:not-a-candidate | skipped:not-a-candidate | 2 | 0 | 2 | 1991 | 114 | not-reported | not-reported | not-reported | 7811 | 

## Notes

- The Agent disables AI Gateway payload log collection on each model request. The harness does not change the gateway-wide setting.
- Estimated cost is not reported because the local Workflow status does not expose AI Gateway billing data.
- Missing provider credentials appear as `missing-credential`.
- Raw provider responses are not included.
