# Data snapshot

The checked-in snapshot was captured on **2026-08-02** from public company job boards. It includes every posting whose Greenhouse location label contains `New York`, `NYC`, or `Manhattan` for the 20 selected companies.

## Job sources

Each job retains its canonical source URL. The board feeds are documented by the [Greenhouse Job Board API](https://developers.greenhouse.io/job-board.html), whose public GET endpoints do not require authentication.

| Company | Public board |
|---|---|
| Squarespace | `boards-api.greenhouse.io/v1/boards/squarespace/jobs` |
| Cockroach Labs | `boards-api.greenhouse.io/v1/boards/cockroachlabs/jobs` |
| Yext | `boards-api.greenhouse.io/v1/boards/yext/jobs` |
| VTS | `boards-api.greenhouse.io/v1/boards/vts/jobs` |
| SeatGeek | `boards-api.greenhouse.io/v1/boards/seatgeek/jobs` |
| TripleLift | `boards-api.greenhouse.io/v1/boards/triplelift/jobs` |
| DoubleVerify | `boards-api.greenhouse.io/v1/boards/doubleverify/jobs` |
| Maven Clinic | `boards-api.greenhouse.io/v1/boards/mavenclinic/jobs` |
| Formation Bio | `boards-api.greenhouse.io/v1/boards/formationbio/jobs` |
| Fireblocks | `boards-api.greenhouse.io/v1/boards/fireblocks/jobs` |
| Fanatics | `boards-api.greenhouse.io/v1/boards/fanaticsinc/jobs` |
| Glossier | `boards-api.greenhouse.io/v1/boards/glossier/jobs` |
| Peloton | `boards-api.greenhouse.io/v1/boards/peloton/jobs` |
| Lyft | `boards-api.greenhouse.io/v1/boards/lyft/jobs` |
| Asana | `boards-api.greenhouse.io/v1/boards/asana/jobs` |
| Pinterest | `boards-api.greenhouse.io/v1/boards/pinterest/jobs` |
| Algolia | `boards-api.greenhouse.io/v1/boards/algolia/jobs` |
| Klaviyo | `boards-api.greenhouse.io/v1/boards/klaviyo/jobs` |
| Mixpanel | `boards-api.greenhouse.io/v1/boards/mixpanel/jobs` |
| Komodo Health | `boards-api.greenhouse.io/v1/boards/komodohealth/jobs` |

## Office anchors

The primary NYC office addresses were hand-curated from public company and building information, then geocoded once against the public Nominatim service under its one-request-per-second policy. Coordinates are stored in the snapshot, so the shipped application does not call a geocoder.

These are map anchors for the PoC, not claims that a specific employee or team reports to that building. A production dataset needs an address-review workflow, per-record provenance, and recurring revalidation.

Google Maps, Street View, Photorealistic 3D Tiles, and Aerial View are loaded at runtime only. Their imagery, Aerial View media, and short-lived signed media URLs are not copied into the static job snapshot or persisted as thumbnails, downloads, screenshots, caches, or application data. Runtime imagery is not evidence that a posting is assigned to the displayed office; the curated coordinates remain the only application-owned office anchor.

## Freshness contract

The interface always shows the snapshot date. It does not call a stale posting “open” after capture, infer a hybrid schedule, or fabricate salary and department metadata. Canonical source links are the authority for current availability and full details.
