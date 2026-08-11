# Job on a Map

A responsive map-first browser for technology jobs at physical NYC offices. The proof of concept pairs a searchable listing rail with company-level map markers, making office location a first-class part of job discovery.

## What is included

- A generated 37-employer registry with reviewed public board identities and explicit verified-exact or borough-centroid anchors; the pipeline has no 20-company ceiling.
- Current NYC-eligible listings refreshed server-side from documented anonymous Greenhouse, Ashby, and Lever APIs.
- A local-first Cloudflare Worker using D1 for normalized last-good state, Queues for isolated board refreshes, and KV for deterministic published feeds.
- Progressive same-origin NDJSON loading with resumable cold starts, retained last-good data, and explicit loading/partial/error states.
- Company-logo or deterministic monogram markers with live result counts.
- Identity-aware low-zoom logo stacks plus collision fan-out for expanded dense offices and exact building co-tenants.
- Exact office points only for exact anchors; centroid anchors never masquerade as street locations.
- Keyword search across title and company.
- Synchronized map, list, company focus, and job details.
- Sticky, collapsible company groups with arrow-key movement through headers and jobs.
- One-column desktop cards with an expanded in-place detail sidebar.
- Other company listings attached to the same NYC office anchor.
- Google vector maps with selected-office Street View and detail-level location zoom.
- Google Aerial View API flyovers and attributed Google Places photos in expanded desktop and mobile job details; Places imagery is contextual and may depict a nearby Place rather than the exact building or employer-controlled space.
- Complete desktop and mobile flows.
- Canonical source links for current posting details.
- No job-data credential or deployed Cloudflare resource is required for local use.

Coordinates are application-owned company anchors, not evidence that a posting or team is assigned there. Exact anchors carry verified/corroborated/likely confidence; borough and city centroids are explicit fallbacks. Provider location labels determine NYC eligibility, while the canonical posting remains authoritative. See [`docs/data-sources.md`](docs/data-sources.md).

## Stack

- Vite + React 19 + TypeScript
- Tailwind CSS 4
- shadcn/ui primitives with the default Slate theme in light mode
- Google Maps JavaScript API + Street View + Places API (New) + Aerial View API/native video
- Cloudflare Workers + D1 + Queues + KV through the Cloudflare Vite plugin/Miniflare
- Vitest + Testing Library
- Playwright + axe-core

## Run locally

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

The browser key's Google Cloud project must have the Maps JavaScript API, Places API (New), and Aerial View API enabled. Restrict that key by HTTP referrer and allow only those APIs. Standard Vitest and Playwright runs use explicit zero-network map and Aerial View adapters plus a zero-network Places photo test mode, so they do not require credentials or issue Google requests.

`GOOGLE_PLACES_API_KEY` is a separate, optional Worker-only secret for bounded office Place ID lookup. Its local name-only template is `.dev.vars.example`. Actual `.dev.vars*` secret files are ignored by Git (with the checked-in template as the explicit exception). Leave the binding absent or empty for normal credential-free development; the Worker then performs zero Places lookups. If local lookup is intentionally enabled, copy the template to `.dev.vars` and set the Worker key there—never reuse or expose the browser key.

Production Places lookup enablement remains intentionally absent pending Kaio's billing-account and terms review. This repository does not configure production secrets or deployment for it. Only after Kaio explicitly authorizes production configuration, set the Worker secret interactively with `bunx wrangler secret put GOOGLE_PLACES_API_KEY --config wrangler.jsonc`; do not run that command before authorization.

Aerial View media, its short-lived signed URLs, and Google Places photos with their author attribution are runtime-only and are never persisted. An available flyover autoplays muted and inline, retains native controls, and does not loop.

### Optional reviewed-board refresh

With the local Worker running, trigger the approved registry explicitly:

```bash
curl -X POST http://127.0.0.1:5173/api/jobs/refresh
```

A new run returns HTTP `202`; an existing active run is reused. Local Queue consumers then issue anonymous live GET requests to the reviewed Greenhouse, Ashby, and Lever boards. This is separate from deterministic tests and requires network access, but no job-data credentials.

## Quality commands

```bash
bun run lint
bun run typecheck
bun run test
bun run test:local-worker
bun run test:e2e
bun run build
```

Standard Vitest and Playwright runs explicitly use zero-network test sources for both maps and job boards. They require no credentials and make no Google or job-board provider requests.

`bun run test:local-worker` copies the project into an isolated temporary directory, applies the real D1 migrations/bootstrap, starts the Vite/Worker runtime on strict port 4187, and verifies progressive rendering plus a 22-company warm KV feed. Browser egress is blocked and asserted empty.

With restricted Google credentials configured, run the explicit opt-in live smoke test separately:

```bash
bun run test:google-live
```

The Google-live test uses production Google Maps and Aerial View adapters plus production Places photo behavior. Jobs remain deterministic fixtures, and no job-board provider requests are made. Playwright's Chromium runtime is required once per machine:

```bash
bunx playwright install chromium
```

## Architecture

- `data/curation/employer-seeds.json`: strict identity, board, representative-role, and anchor evidence inputs.
- `data/registry/employers.json`: deterministic generated production registry with 37 employers.
- `src/data/approved-employer-registry.ts`: strict generated-registry import/validation seam.
- `src/data/job-boards/`: strict Greenhouse, Ashby, and Lever normalization plus versioned five-borough location rules.
- `worker/refresh/`: run creation, Queue messages, complete-operation deadlines, classification, and durable success/failure transitions.
- `worker/db/`: D1 generated-registry, active-run, board-lease, last-good job, and publication contracts.
- `worker/feed/`: deterministic KV publication, warm streaming, and resumable cold D1 feeds.
- `src/data/worker-client/`: bounded streaming NDJSON parser and incremental same-origin data source.
- `scripts/curation/`: bounded discovery, deterministic registry generation, and offline/live evidence review.
- `src/data/repository.ts`: pure keyword search and company grouping over the current dataset.
- `src/hooks/use-job-data.ts`: asynchronous job-data lifecycle and retry state.
- `src/hooks/use-job-search.ts`: dataset-backed search, selection, and URL product state.
- `src/test/fixtures/job-data-source.ts`: explicit deterministic test source; `src/test/fixtures/job-dataset.ts` supplies its small fixture dataset.
- `src/lib/marker-layout.ts`: deterministic screen-space collision layout.
- `src/components/map/`: Google map, selected-office Street View, test adapter, and accessible company markers.
- `src/components/aerial-view/`: Aerial View API lookup lifecycle, native video/status surface, and zero-network test placeholder.
- `src/components/jobs/`: data boundary, result cards, company groups, empty state, and details.
- `src/components/layout/`: separate desktop and mobile compositions, including the persistent desktop map/detail split.
- `src/components/ui/`: shadcn-owned primitive source.

## Cloudflare boundary

The application runs locally with Miniflare-backed D1, Queues, and KV. One Worker serves the Vite assets and job APIs. No deployed resources are required for development or standard tests. Deployment/provisioning remains an explicit external operation and is not performed by repository scripts.

## Deliberate constraints

Commute estimates, office-attendance schedules, building search, saved jobs, advanced filters, live discovery, and automatic registry promotion remain deferred. Unknown salary, experience, benefits, hybrid policy, commute, and office-assignment data is omitted rather than inferred.

Scheduled refreshes process only the checked-in approved registry. Discovery and office evidence review remain local curation commands with human approval.
