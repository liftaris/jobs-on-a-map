# Cloudflare Browser Agent office lookup probe

**Date:** 2026-08-10  
**Purpose:** Compare a Cloudflare Agent using Browser Run and Workers AI with the earlier Google Places office lookup probe.

## Probe architecture

The temporary probe ran as a real Cloudflare `Agent` Durable Object under local Wrangler. Workers AI and Browser Run were remote Cloudflare bindings; no JOAM runtime code or registry data was changed.

For each employer, the Agent:

1. opened Bing in a Browser Run Puppeteer session;
2. searched for the company, NYC, corporate office, address, and curated company domain;
3. extracted Bing organic result links;
4. asked `@cf/zai-org/glm-4.7-flash` to choose at most two sources;
5. opened those source pages in a second browser session;
6. asked the model to return an exact NYC office only when the rendered page clearly associated the employer with the street address.

The browser closed before each model assessment so model latency did not count as browser time. The model was instructed to reject retail locations, studios, registered agents, city-only statements, and unrelated same-name businesses.

Google Search was tested first, but Browser Run received Google's unusual-traffic page and then HTTP 429. Bing was therefore used for the measured sample.

## Sample

The measured sample contained all eight centroid employers plus two known exact-address controls:

- Algolia
- Coinbase
- Kalshi
- Peloton
- Perplexity
- Reddit
- Robinhood
- Vercel
- Datadog, exact control
- Formation Bio, exact control

## Results

| Employer | Registry state | Probe outcome |
|---|---|---|
| Algolia | centroid | Model structured-output failure after reading Algolia and Wikipedia |
| Coinbase | centroid | No result; sources described remote-first or San Francisco headquarters context |
| Kalshi | centroid | Model structured-output failure after reading Kalshi News and Wikipedia |
| Peloton | centroid | Model structured-output failure after reading Peloton and Wikipedia |
| Perplexity | centroid | No result; selected employer pages did not yield usable exact-address evidence |
| Reddit | centroid | Browser session launch rate-limit failure |
| Robinhood | centroid | No result; selected sources identified Menlo Park rather than an NYC corporate office |
| Vercel | centroid | No result; selected sources identified San Francisco and exposed no NYC street address |
| Datadog | exact control | No result; employer pages named New York City but exposed no street address |
| Formation Bio | exact control | No result; Bing returned dictionary-style results for “formation” rather than the employer |

Aggregate outcome:

| Outcome | Count |
|---|---:|
| Exact office found | 0 / 10 |
| Conservative no-result | 6 / 10 |
| Model structured-output failures | 3 / 10 |
| Browser rate-limit failures | 1 / 10 |
| Centroid offices resolved | 0 / 8 |
| Exact controls reproduced | 0 / 2 |

The Agent was better than raw Places name matching at rejecting misleading venues and same-name businesses, but it did not improve exact-office recall.

## Browser execution findings

Quick Actions were a poor fit for a multi-page Agent because every action launched a browser. The free plan allows only one new Browser Session every 20 seconds and one Quick Action request every 10 seconds.[2]

A single persistent session avoided repeated-launch failures but initially billed model-selection latency as browser time. The most efficient tested pattern used:

- one short browser session for search;
- close browser;
- model selects source links;
- observe the free-plan launch interval;
- one short browser session for up to two source pages;
- close browser;
- model assesses evidence.

This reduced browser time from roughly 31 seconds in the first persistent-session attempt to approximately 3–5 seconds for typical measured cases.

Browser page reading itself worked. The larger problems were search-engine bot controls, weak search results for ambiguous company names, source pages that omitted street addresses, and unreliable structured JSON from the selected model.

## Measured usage and cost

Across the 10 measured cases:

| Metric | Observed |
|---|---:|
| Browser launches | 17 |
| Browser session time | 32.789 seconds |
| Browser launch waiting | 60 seconds |
| Total wall time | 600.396 seconds |
| Average wall time | 60.040 seconds/company |
| Measured model input tokens | 21,744 |
| Measured model output tokens | 12,751 |
| Approximate measured neurons | 583.728 |

Failed structured-output calls did not always return token usage, so the AI total is a lower bound.

Cloudflare Browser Run includes 10 browser-minutes per day on Workers Free. Workers Paid includes 10 browser-hours per month, then charges $0.09 per additional browser-hour.[1] Workers AI includes 10,000 neurons per day and prices GLM-4.7-Flash at $0.06 per million input tokens and $0.40 per million output tokens.[3][4]

The measured sample therefore had no incremental Cloudflare charge while inside the free allocations. At list rates above the included allocations:

| Component | Paid-rate equivalent |
|---|---:|
| Browser time | $0.000820 total |
| Measured AI usage | at least $0.006405 total |
| Combined | at least $0.007225 total |
| Combined average | at least $0.000722/company |

The Google Places probe made 49 Text Search requests. Requesting `websiteUri` triggers the Text Search Enterprise SKU.[6] That SKU includes 1,000 monthly requests and then costs $35 per 1,000 requests.[5] The Places probe therefore also fit inside its free allocation; above the cap, its 49 calls would have a $1.715 list-rate equivalent, or approximately $0.0464 per registry company.

The billing comparison is not an effectiveness equivalence: Places tested all 37 employers and reproduced 24 of 29 known company anchors, while the Browser Agent tested 10 employers and found no exact addresses.

## Conclusion

Browser Run plus Workers AI is inexpensive in raw usage but was substantially slower and less effective than Places for this task.

It should not be JOAM's primary office-discovery path. The test supports the existing design choice to use a search API plus bounded direct page fetches, with Browser Run deferred.

If Browser Run is added later, it should be a targeted fallback after a normal search provider has already identified a promising JavaScript-only source URL. It should reuse one session for source navigation, close the browser during model reasoning, and use forced tool calls or provider-native JSON output rather than relying on free-form structured generation.

## Sources

[1] https://developers.cloudflare.com/browser-rendering/pricing — Cloudflare Browser Run pricing
[2] https://developers.cloudflare.com/browser-rendering/platform/limits — Cloudflare Browser Run limits
[3] https://developers.cloudflare.com/workers-ai/platform/pricing — Cloudflare Workers AI pricing
[4] https://developers.cloudflare.com/workers-ai/models/glm-4.7-flash — Cloudflare GLM-4.7-Flash model
[5] https://developers.google.com/maps/billing-and-pricing/pricing — Google Maps Platform pricing
[6] https://developers.google.com/maps/documentation/places/web-service/data-fields — Google Places data fields and SKUs
