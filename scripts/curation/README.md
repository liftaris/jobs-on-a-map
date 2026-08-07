# JOAM local curation

These scripts build a dated candidate universe and review evidence. They do not publish employers automatically. The production registry accepts only manually reviewed entries that pass all gates.

## Approval gates

An approved employer requires all of the following:

1. A current anonymous Greenhouse, Ashby, or Lever board supported by the Worker adapters.
2. At least one current five-borough role that passes the versioned technical-role classifier.
3. An exact NYC address supported by an employer-owned office, headquarters, careers, contact, legal, or corporate page.
4. Reviewed coordinates and a local logo copied from an employer-owned asset, with SHA-256, media type, and dimensions pinned.
5. Canonical provider job URLs. No descriptions, raw payloads, application forms, or inferred compensation are retained.

Job location labels, DOL worksites, geocoder results, ATS labels such as `NYC HQ`, and third-party directories never prove an office address by themselves.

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

## Employer-owned address discovery

For each nominated domain:

1. Read `robots.txt` and sitemap declarations.
2. Enumerate a bounded set of same-domain pages from sitemaps and common paths: `contact`, `locations`, `offices`, `about`, `careers`, `privacy`, `terms`, `legal`, and `imprint`.
3. Extract visible text, JSON-LD `Organization`/`PostalAddress`, and structured footer addresses.
4. Compare a normalized exact-address candidate from SBS, GLEIF, SEC, NYS, DOL, or manual Built In review.
5. Preserve the exact employer URL, evidence kind, and review date. A human approves the office claim.
6. Geocode only after approval. Geocoder output supplies coordinates, not address evidence.

Respect robots and explicit site terms. Do not enumerate undocumented private APIs, bypass bot controls, or search private browser requests.

## Commands

### Validate the checked-in review

```bash
bun scripts/curation/review-candidates.ts
```

This checks manifest/candidate integrity, registry identity, evidence fields, and local logo assets without network access.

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
- `data/curation/candidates.json`: reviewed approved/pending status with representative current role and exact evidence URLs.
- `src/data/approved-employer-registry.ts`: the production trust boundary.
- `public/logos/`: reviewed employer-owned assets used by the product.

Candidate status is time-scoped. Re-run live checks before release or after changing the registry.
