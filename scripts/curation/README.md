# JOAM local curation

These scripts build a dated candidate universe and deterministically generate the production registry. The current generated artifact contains 37 supported employers and has no legacy 20-company ceiling.

## Approval gates

Every generated employer requires:

1. A current anonymous Greenhouse, Ashby, or Lever board supported by the Worker adapters.
2. At least one current five-borough role that passes the versioned technical-role classifier.
3. Either an exact verified/corroborated/likely address or an explicit borough/NYC centroid supported by posting-location evidence.
4. Reviewed NYC coordinates. Logos are optional; verified local assets retain SHA-256, media type, and dimensions.
5. Canonical provider job URLs. No descriptions, raw payloads, application forms, or inferred compensation are retained.

An anchor never proves that a role is assigned to that point. Centroids carry no street address and exact points retain their evidence confidence.

## Public office-address nomination sources

| Source | Useful fields | Meaning | JOAM use |
|---|---|---|---|
| [NYC SBS Certified Business List `ci93-uc8s`](https://data.cityofnewyork.us/d/ci93-uc8s) | Business/mailing address, website, borough, coordinates, BIN, BBL | Certified-business address | High-value nomination and domain join for covered firms |
| [NYC DCWP Issued Licenses `w7w3-xahh`](https://data.cityofnewyork.us/d/w7w3-xahh) | Licensed business name, complete premises address, coordinates | Licensed premises, limited business categories | Nomination/corroboration only |
| [NYS Active Corporations `n9v6-gdp6`](https://data.ny.gov/d/n9v6-gdp6) | Legal name, DOS ID, filing location fields | Often process/registration address; physical-location coverage is limited | Legal-name/ID join, not office proof |
| [NYS Corporation Address History `2tms-hftb`](https://data.ny.gov/d/2tms-hftb) | DOS ID and address type | Service of process, agent, CEO, or principal executive office | Prioritize address type 4, then verify on employer domain |
| [GLEIF LEI API](https://api.gleif.org/api/v1/lei-records) | Legal and headquarters address, LEI, registration IDs, update dates | Explicit headquarters when populated, but may be stale or wrong | Strong nomination/corroboration |
| [SEC EDGAR Submissions](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) | CIK, EIN, business/mailing address, filings | Filer metadata; a filing cover page may explicitly say principal executive office | Strong regulatory corroboration |
| [DOL OFLC disclosure data](https://www.dol.gov/agencies/eta/foreign-labor/performance) | Employer, FEIN, SOC, worksite, secondary entity | Employment/worksite signal, not an employer office | Candidate-universe discovery only |
| [Built In NYC](https://www.builtinnyc.com/companies) | Company identity, profile, city/location, official website link | Third-party company directory; exact street addresses are inconsistent | Manual nomination/domain discovery only |

Built In is not the bulk address source it first appears to be. Sample public profiles consistently exposed company and city/location context and linked official websites, but did not reliably expose exact street addresses. Built In's current terms also restrict crawling/scraping and copying substantial site content. Do not automate or redistribute its profiles. A reviewer may use a public profile to discover an employer domain, then the pipeline continues only against permitted public datasets and the employer's own site.

Checkbook NYC is useful for vendor/payee identity and spend, but its documented feeds do not expose a general vendor-address field. WARN data describes impacted work sites. PLUTO/DOB/DOF describe buildings, parcels, permits, or owners rather than a complete tenant directory. None is a general technology-office registry.

## Exact-address and centroid selection

For each nominated domain:

1. Read `robots.txt` and sitemap declarations.
2. Enumerate a bounded set of same-domain pages from sitemaps and common paths: `contact`, `locations`, `offices`, `about`, `careers`, `privacy`, `terms`, `legal`, and `imprint`.
3. Extract visible text, JSON-LD `Organization`/`PostalAddress`, and structured footer addresses.
4. Compare a normalized exact-address candidate from SBS, GLEIF, SEC, NYS, DOL, or manual Built In review.
5. Preserve source URLs, evidence kinds, confidence, and review date.
6. If no exact candidate survives, use the accepted posting's borough centroid or NYC centroid without synthesizing a street.

Respect robots and explicit site terms. Do not enumerate undocumented private APIs, bypass bot controls, or search private browser requests.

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

A live failure exits nonzero. Before release, maintainers must demote the affected registry/candidate entry and commit the updated review; the command does not mutate approval state automatically.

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

- `data/curation/manifest.json`: pinned source URLs, sizes, digests, parser/rule versions, and limitations.
- `data/curation/employer-seeds.json`: strict board, representative-role, anchor, and evidence inputs.
- `data/registry/employers.json`: deterministic generated 37-employer production registry.
- `data/registry/manifest.json`: minimum count and SHA-256 integrity metadata.
- `src/data/approved-employer-registry.ts`: strict generated-artifact import boundary.
- `public/logos/`: optional reviewed employer-owned assets; missing logos use monograms.

Candidate status is time-scoped. Re-run live checks before release or after changing the registry.
