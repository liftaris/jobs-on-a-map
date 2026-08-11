# Google Agent Search office lookup probe

**Date:** 2026-08-10  
**Project:** `joam-504607`  
**Purpose:** Test whether Google Agent Search over JOAM's curated employer domains can surface useful NYC office evidence.

## Setup

The probe created a disposable basic website-search data store with one include pattern for each of JOAM's 37 employer domains. Basic website search supports up to 50 included URL patterns, so the current registry fits in one data store.[1]

The test used:

- `PUBLIC_WEBSITE` content;
- basic website indexing, not advanced indexing;
- one Enterprise website-search app;
- no generative-answer add-on;
- 37 initial searches, one per employer;
- 8 refined address searches, one per centroid employer.

Website search requires the Enterprise search tier. The app can query the index programmatically and return document titles, URLs, snippets, and extractive content.[3][4]

The data store and all 37 domain patterns became searchable immediately using pages already known to Google. No domain ownership verification was required for the basic index.

## Coverage

Initial search query:

```text
"<company>" "New York" office address
```

Aggregate response:

| Metric | Result |
|---|---:|
| Companies queried | 37 |
| Successful API responses | 37 / 37 |
| Companies with at least one result | 37 / 37 |
| Companies with at least one own-domain result | 37 / 37 |
| Total returned results | 361 |
| Own-domain results | 356 / 361, 98.6% |

Formation Bio returned four results, Mammoth Brands seven, and the remaining employers generally returned ten.

## Existing exact-anchor reproduction

The analysis normalized common street abbreviations and checked whether any of each company's top ten results contained the stored address's first address line.

| Outcome | Count |
|---|---:|
| Stored street address reproduced | 16 / 29 |
| Stored street address not reproduced | 13 / 29 |
| Address reproduction rate | 55.2% |

Address-bearing results were found for:

- Airtable
- Betterment
- Braze
- Chime
- Clear Street
- Cockroach Labs
- Databricks
- Datadog
- Figma
- Mammoth Brands
- Point72
- Ramp
- SeatGeek
- Spotify
- TripleLift
- Yext

No stored street match appeared in the top ten results for:

- Asana
- Brex
- DoubleVerify
- Fanatics
- Formation Bio
- Gemini
- Gusto
- MongoDB
- The New York Times Company
- Okta
- OpenAI
- Rent the Runway
- VTS

The source context varied. Some addresses appeared on company contact or office-location pages; others appeared in investor filings, legal pages, privacy policies, or event pages. An address match is therefore evidence, not automatic proof of a current office.

## Centroid results

The refined query was:

```text
"<company>" "New York, NY" office street address headquarters
```

| Employer | Result | Assessment |
|---|---|---|
| Algolia | Employer pages confirmed a New York office but exposed no street address | unresolved |
| Coinbase | `228 Park Ave S #23008` and other addresses appeared in support, complaint, and legal contexts | reject as office evidence |
| Kalshi | Company sweepstakes terms named `416 W. 13th` for Kalshi's Legal Department | plausible `likely` candidate, context-limited |
| Peloton | Employer support/contact pages named `441 Ninth Avenue, 6th Floor` as New York Headquarters | strong candidate |
| Perplexity | Results came from Perplexity-hosted finance documents about unrelated companies | reject |
| Reddit | A 2025 Reddit legal filing stated that Reddit maintains an office at One World Trade Center with more than 300 employees | strong candidate |
| Robinhood | Pages confirmed a New York office, but exact addresses belonged to counterparties or companies mentioned in filings | unresolved |
| Vercel | Careers pages confirmed New York office work but exposed no street address | unresolved |

The probe therefore produced two strong exact candidates and one plausible lower-confidence candidate from the eight centroid employers.

## Comparison with prior probes

| Provider | Known exact reproduction | Centroid exact candidates | Main behavior |
|---|---:|---:|---|
| Google Places | 24 / 29 | 0 / 8 strong candidates | Excellent known-address verification; weak office discovery |
| Cloudflare Browser Agent | 0 / 2 controls | 0 / 8 | Context-aware but slow, bot-limited, and unreliable |
| Google Agent Search | 16 / 29 | 2 strong + 1 plausible / 8 | Strong employer-domain discovery with context-sensitive false positives |

Agent Search does not replace relevance assessment. Domain ownership of a page does not mean every address on that page belongs to the employer. Perplexity finance pages and Robinhood filings demonstrated this directly.

## Cost

The probe made 45 search queries. Agent Search currently includes 10,000 queries per account per month for exploration. Enterprise website search is $4 per 1,000 queries after the free allowance.[5]

The test therefore incurred no expected query charge within the free allowance. Its list-rate equivalent above the allowance was $0.18.

Agent Search also includes 10 GiB of index storage. Website storage is estimated as 500 KiB per indexed page, so broad domain patterns should not be left running unnecessarily.[5]

## Recommendation

Agent Search is technically effective for JOAM's current bounded employer registry. It is substantially better than browser-driven search and materially better than Places for discovering missing office evidence.

Recommended role:

```text
Agent Search over curated employer domains
  -> return own-domain pages and snippets
  -> deterministic company/domain checks
  -> model assesses whether the address belongs to the employer office
  -> persist source evidence and likely anchor
```

Use the search result only as a candidate. Require contextual classification that distinguishes:

- corporate office or headquarters;
- mailing or complaint address;
- registered or legal address;
- customer venue or studio;
- address of another entity mentioned on an employer-hosted page.

The current 37-domain registry fits inside the 50-pattern basic-search limit. If employer coverage grows beyond 50 domains, JOAM would need multiple data stores, a different search provider, or a broader indexing design.[1][2]

## Cleanup

The probe used disposable Agent Search resources. Search output was retained only long enough to aggregate these findings. The Enterprise search app, website data store, target-site registrations, temporary scripts, and locally saved raw results were deleted after the test.

## Sources

[1] https://docs.cloud.google.com/generative-ai-app-builder/docs/prepare-data — Agent Search website data preparation
[2] https://docs.cloud.google.com/generative-ai-app-builder/docs/create-data-store-es — Create an Agent Search data store
[3] https://docs.cloud.google.com/generative-ai-app-builder/docs/create-engine-es — Create an Agent Search app
[4] https://docs.cloud.google.com/generative-ai-app-builder/docs/preview-search-results — Get Agent Search results
[5] https://cloud.google.com/generative-ai-app-builder/pricing — Agent Search pricing
