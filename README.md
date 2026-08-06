# Job on a Map

A responsive map-first browser for technology jobs at physical NYC offices. The proof of concept pairs a searchable listing rail with company-level map markers, making office location a first-class part of job discovery.

## What is included

- A curated registry of 20 selected technology companies, each with one Manhattan office anchor and a reviewed public job-board identifier.
- Current NYC-eligible listings loaded in the browser from documented anonymous job-board APIs.
- Provider-neutral adapters for Greenhouse, Ashby, and Lever. The current production registry is entirely Greenhouse-backed.
- A per-board browser cache that evaluates a six-hour TTL when job data loads on app mount or retry, with stale-while-revalidate behavior.
- Explicit loading, partial-data, stale-data, and total-error states with retry support.
- Company-logo markers with live result counts.
- Collision fan-out for dense office areas and exact building co-tenants.
- Keyword search across title and company.
- Synchronized map, list, company focus, and job details.
- One-column desktop cards with an expanded in-place detail sidebar.
- Other company listings attached to the same NYC office anchor.
- Google Maps with selected-office Street View.
- One lazy compact Photorealistic 3D Tiles preview for the focused company.
- Google Aerial View API flyovers in expanded desktop job details.
- Complete desktop and mobile flows.
- Canonical source links for current posting details.
- No job-data key, backend, or database.

Office coordinates are application-owned anchors, not evidence that a posting or team is assigned to that building. Provider location labels determine NYC eligibility, while the canonical posting remains the authority for availability and details. See [`docs/data-sources.md`](docs/data-sources.md) for provenance and freshness limits.

## Stack

- Vite + React 19 + TypeScript
- Tailwind CSS 4
- shadcn/ui primitives with the default Slate theme in light mode
- Google Maps JavaScript API + Street View + Aerial View API/native video
- deck.gl + Google Photorealistic 3D Tiles for the compact focused-company preview
- Vitest + Testing Library
- Playwright + axe-core

## Run locally

```bash
bun install
cp .env.example .env.local
bun run dev
```

No credential is required for job-board data. Fill these browser-restricted Google values in `.env.local` before starting the production map runtime:

```dotenv
VITE_GOOGLE_MAPS_API_KEY=...
VITE_GOOGLE_MAPS_ID=...
```

The Google Cloud project must have billing plus the Maps JavaScript API, Map Tiles API, and Aerial View API enabled. Restrict the key by HTTP referrer and to those three APIs. Standard Vitest and Playwright runs use explicit zero-network map and Aerial View adapters, so they do not require credentials or issue Google requests.

Aerial View media and its short-lived signed URLs are runtime-only and are never persisted. An available flyover autoplays muted and inline, retains native controls, and does not loop.

## Quality commands

```bash
bun run lint
bun run typecheck
bun run test:run
bun run test:e2e
bun run build
```

Standard Vitest and Playwright runs explicitly use zero-network test sources for both maps and job boards. They require no credentials and make no Google or job-board provider requests.

With restricted Google credentials configured, run the explicit opt-in, billable live smoke test separately:

```bash
bun run test:google-live
```

The Google-live test uses production Google Maps and Aerial View adapters with deterministic fixture jobs, so it remains billable while making no job-board provider requests. Playwright's Chromium runtime is required once per machine:

```bash
bunx playwright install chromium
```

## Architecture

- `src/data/company-registry.ts`: curated company identities, board identifiers, logos, and office anchors.
- `src/data/job-boards/`: Greenhouse, Ashby, and Lever adapters plus normalized validation, per-board Cache Storage, and the browser data source.
- `src/data/repository.ts`: pure keyword search and company grouping over the current dataset.
- `src/hooks/use-job-data.ts`: asynchronous job-data lifecycle and retry state.
- `src/hooks/use-job-search.ts`: dataset-backed search, selection, and URL product state.
- `src/test/fixtures/job-data-source.ts`: explicit deterministic test source; `src/test/fixtures/job-dataset.ts` supplies its small fixture dataset.
- `src/lib/marker-layout.ts`: deterministic screen-space collision layout.
- `src/components/map/`: Google map, selected-office Street View, test adapter, and accessible company markers.
- `src/components/three-d/`: compact-only lazy raw Photorealistic 3D Tiles preview with a fixed, non-interactive camera, attribution, and local error handling.
- `src/components/aerial-view/`: Aerial View API lookup lifecycle, native video/status surface, and zero-network test placeholder.
- `src/components/jobs/`: data boundary, result cards, company groups, empty state, and details.
- `src/components/layout/`: separate desktop and mobile compositions, including the persistent desktop map/detail split.
- `src/components/ui/`: shadcn-owned primitive source.

## Cloudflare deployment boundary

A low-traffic static Cloudflare Pages deployment can use the direct-browser runtime. Its Cache Storage is per visitor, so each new browser contacts the configured provider boards independently.

Before meaningful public traffic, provider fetching should move behind a same-origin Cloudflare Worker or Pages Function that applies the same normalization contract and uses a shared cache. That Worker, deployment configuration, and shared cache are not implemented.

## Deliberate constraints

Commute estimates, office-attendance schedules, building search, saved jobs, advanced filters, and five-borough coverage are deferred. Unknown salary, team, and policy data is omitted rather than inferred.

There is no scheduled or server-side collector and no shared cache yet. The browser evaluates each board's six-hour TTL when job data next loads on app mount or retry; it does not schedule an in-page refresh when an already-open page crosses that age. Valid stale data is kept when a refresh fails.
