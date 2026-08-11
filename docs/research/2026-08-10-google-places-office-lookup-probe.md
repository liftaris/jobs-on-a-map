# Google Places office lookup probe

**Date:** 2026-08-10  
**Registry:** `2026-08-09.1`  
**Purpose:** Measure whether Google Places can recover JOAM's stored NYC company offices and discover exact offices for employers that still use centroids.

## Method

The probe used the browser Places API already configured for JOAM. It queried all 37 registry employers with:

```text
<company> office New York NY
```

For the 8 centroid employers and exact-address misses, it made one refined request:

```text
<company> corporate office New York NY
```

Each request used a Manhattan location bias, returned at most five candidates, and requested place ID, display name, formatted address, coordinates, business status, website URI, and place types. There were 49 Text Search requests and no provider errors.

A known exact anchor counted as an identity match when a result was within 250 meters of the stored point and either the normalized company name or website domain matched. Centroid employers required an NYC result with both company-name and domain agreement; name-only matches were treated as unsafe because same-name businesses were common.

Google states that Text Search result lists are not guaranteed to remain identical for repeated requests.[3]

## Results

### Existing exact anchors

| Outcome | Count | Rate |
|---|---:|---:|
| Company-specific result at the stored anchor | 24 / 29 | 82.8% |
| Correct building point without a company-specific listing | 1 / 29 | 3.4% |
| No usable result at the stored anchor | 4 / 29 | 13.8% |

The building-only result was Asana: Places returned 3 World Trade Center at the stored coordinate, but not an Asana listing.

The four misses were:

- Chime
- Clear Street
- Databricks
- Mammoth Brands

Representative exact matches included Airtable, Betterment, Brex, Cockroach Labs, Datadog, DoubleVerify, Figma, Formation Bio, Gemini, Gusto, MongoDB, OpenAI, Point72, Ramp, SeatGeek, Spotify, TripleLift, VTS, and Yext.

### Current centroid anchors

No centroid employer produced a strong, company-domain-backed NYC corporate-office result.

| Employer | Best observed result |
|---|---|
| Algolia | San Francisco office |
| Coinbase | Unrelated business named `Investmentcoinbase` |
| Kalshi | No relevant result |
| Peloton | Peloton Studios New York, a customer-facing fitness venue rather than a corporate-office result |
| Perplexity | No relevant result |
| Reddit | No relevant result |
| Robinhood | Unrelated businesses such as RobinHood Diamonds |
| Vercel | San Francisco office |

The refined `corporate office` query did not recover a credible NYC office for any of the eight.

## Interpretation

Places is effective when JOAM already knows the address. It reproduced 24 of 29 company identities at the stored point and located the correct building for one more.

It was ineffective as the primary discovery source for missing anchors. Failure was not limited to small employers: Coinbase, Reddit, Robinhood, Databricks, Chime, and Vercel also failed or returned misleading results. The relevant variable appears to be whether the employer maintains an office-specific public Maps listing, not company size.

Name matching alone is unsafe. Coinbase and Robinhood produced plausible-looking same-name results, while Peloton produced a genuine company venue that was not clearly a corporate office. Website-domain agreement and place context are necessary, but even those do not prove that a venue is the desired company office.

## Recommended use

Use Places as optional supporting evidence after another source nominates an exact address:

```text
source-backed candidate address
  -> Places query using company + address
  -> compare domain, name, place type, and distance
  -> increase or decrease confidence
```

A Places match may strengthen a candidate. A conflict should be retained for context. No Places result should not block a credible source-backed address.

Places should not become the durable address source. Google generally permits indefinite storage of place IDs, but restricts caching or storing other Places content outside documented exceptions.[5]

## Probe hygiene

The probe used temporary scripts and response files. They were deleted after aggregation. No Google Places response content was added to the repository. The test made no changes to JOAM's registry or runtime.

## Sources

[3] https://developers.google.com/maps/documentation/places/web-service/text-search — Places API Text Search (New)
[5] https://developers.google.com/maps/documentation/places/web-service/policies — Google Maps Platform Places policies
