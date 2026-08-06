# Job on a Map

A responsive map-first browser for technology jobs at physical NYC offices. The proof of concept pairs a searchable listing rail with company-level map markers, making office location a first-class part of job discovery.

## What is included

- 298 NYC-labeled openings at 20 selected technology companies.
- One curated Manhattan office anchor per company.
- Company-logo markers with result counts.
- Collision fan-out for dense office areas and exact building co-tenants.
- Keyword search across title and company.
- Synchronized map, list, company focus, and job details.
- One-column desktop cards with an expanded in-place detail sidebar.
- Other company listings attached to the same NYC office anchor.
- Google Maps with selected-office Street View.
- One lazy compact Photorealistic 3D Tiles preview for the focused company.
- Google Aerial View API flyovers in expanded desktop job details.
- Complete desktop and mobile flows.
- Canonical source links and visible snapshot freshness.
- No login, backend, or database.

The static snapshot was captured on **2026-08-02**. See [`docs/data-sources.md`](docs/data-sources.md) for provenance and freshness limits.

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

Fill these browser-restricted values in `.env.local` before starting the production map runtime:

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

With restricted Google credentials configured, run the explicit billable live smoke test separately:

```bash
bun run test:google-live
```

Playwright's Chromium runtime is required once per machine:

```bash
bunx playwright install chromium
```

## Architecture

- `src/data/snapshot.json`: immutable curated data snapshot.
- `src/data/repository.ts`: pure keyword search and company grouping.
- `src/lib/marker-layout.ts`: deterministic screen-space collision layout.
- `src/hooks/use-job-search.ts`: URL-backed product state.
- `src/components/map/`: Google map, selected-office Street View, test adapter, and accessible company markers.
- `src/components/three-d/`: compact-only lazy raw Photorealistic 3D Tiles preview with a fixed, non-interactive camera, attribution, and local error handling.
- `src/components/aerial-view/`: Aerial View API lookup lifecycle, native video/status surface, and zero-network test placeholder.
- `src/components/jobs/`: result cards, company groups, empty state, and details.
- `src/components/layout/`: separate desktop and mobile compositions, including the persistent desktop map/detail split.
- `src/components/ui/`: shadcn-owned primitive source.

## Deliberate constraints

Commute estimates, office-attendance schedules, building search, saved jobs, advanced filters, automated data refresh, and five-borough coverage are deferred. Unknown salary, team, and policy data is omitted rather than inferred.
