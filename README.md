# Job on a Map

A responsive map-first browser for technology jobs tied to reviewed NYC company office records. The app pairs a searchable listing rail with company-level map markers while keeping provider job facts separate from application-owned office addresses and placement.

## What Is Included

- 37 checked-in companies in `data/companies.json`.
- 37 active direct ATS sources across Greenhouse, Ashby, and Lever.
- 29 seeded office records with map placement; companies can also publish a sourced address before coordinates are available.
- Current NYC-eligible listings refreshed server-side from documented anonymous board APIs.
- Cloudflare Worker APIs backed by D1 for normalized source/run/job state, Queues for isolated board refreshes, and KV for deterministic published feeds.
- Progressive same-origin NDJSON loading with resumable cold starts, retained last-good data, and explicit loading/partial/error states.
- Company-logo or deterministic monogram markers, placed office points, low-zoom identity stacks, and an unmapped-company rail.
- Google vector maps with selected-office Street View.
- Google Aerial View flyovers and attributed Google Places photos for exact anchors only; media is runtime-only and never persisted.
- Complete desktop and mobile flows with canonical provider posting links.

Office-address evidence is independent from placement. An evidence-backed address publishes even when the Census Geocoder has no match; the company remains in the unmapped rail until coordinates exist. Coordinates are application-owned placement data, not evidence that a posting or team is assigned there. Provider location labels determine NYC eligibility, while the canonical posting remains authoritative. See [docs/data-sources.md](docs/data-sources.md).

## Stack

- Vite + React 19 + TypeScript
- Tailwind CSS 4
- shadcn/ui primitives
- Google Maps JavaScript API + Street View + Places API (New) + Aerial View API
- Cloudflare Workers + D1 + Queues + KV
- Vitest + Testing Library
- Playwright + axe-core

## Run Locally

```bash
bun install
cp .env.example .env.local
bun run worker:types
bun run db:migrate:local
bun run db:bootstrap:local
bun run dev
```

No credential is required for job-board data. Fill these browser-restricted Google values in `.env.local` before starting the production map runtime:

```dotenv
VITE_GOOGLE_MAPS_API_KEY=...
VITE_GOOGLE_MAPS_ID=...
```

The browser key's Google Cloud project must have Maps JavaScript API, Places API (New), and Aerial View API enabled. Standard Vitest and Playwright runs use zero-network map/media adapters and do not require credentials.

### Local Refresh

With the local Worker running, trigger a refresh and wait for that exact run's warm feed:

```bash
bun run jobs:refresh:local
```

On success the command prints a concise JSON record:

```json
{"status":"ok","runId":"..."}
```

## Quality Commands

```bash
bun run lint
bun run typecheck
bun run test
bun run test:research
bun run build
```

`bun run test:local-worker` copies the project into an isolated temporary directory, applies the real D1 migrations/bootstrap, starts the Vite/Worker runtime on strict port 4187, and verifies progressive rendering plus a warm KV feed. Browser egress is blocked and asserted empty.

With restricted Google credentials configured, run the explicit opt-in live smoke test separately:

```bash
bun run test:google-live
```

## Architecture

- `data/companies.json`: authoritative company, alias, source, override, logo, and optional exact-anchor seed.
- `scripts/bootstrap-companies.ts`: writes idempotent bootstrap SQL from `data/companies.json`.
- `migrations/0001_job_feed.sql`: canonical pre-release D1 baseline.
- `src/data/company-seed/`: strict seed artifact types and validation.
- `src/data/job-boards/`: Greenhouse, Ashby, and Lever normalization plus five-borough location rules.
- `worker/db/`: normalized company/source snapshots, source-fenced runs, board leases, last-good jobs, and publication contracts.
- `worker/refresh/`: run creation, Queue messages, fetch deadlines, classification, and durable success/failure transitions.
- `worker/feed/`: deterministic KV publication, warm streaming, and resumable cold D1 feeds.
- `src/data/worker-client/`: bounded streaming NDJSON parser and incremental same-origin data source.
- `src/hooks/use-job-data.ts`: asynchronous job-data lifecycle and retry state.
- `src/hooks/use-job-search.ts`: dataset-backed search, selection, and URL product state.
- `src/components/map/`: Google map, placed-office markers, unmapped-company rail, selected-office Street View, and accessible marker controls.
- `src/components/aerial-view/` and `src/components/place-photos/`: runtime-only placed-office media surfaces.

## Cloudflare Boundary

The application runs locally with Miniflare-backed D1, Queues, and KV. One Worker serves the Vite assets and job APIs. No deployed resources are required for development or standard tests. Deployment/provisioning remains an explicit external operation and is not performed by repository scripts.

## Deliberate Constraints

Commute estimates, office-attendance schedules, building search, saved jobs, advanced filters, live discovery, dynamic multi-source fan-out, and automatic company promotion remain deferred. Unknown salary, experience, benefits, hybrid policy, commute, and office-assignment data is omitted rather than inferred.
