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
- Complete desktop and mobile flows.
- Canonical source links and visible snapshot freshness.
- No login, backend, database, or map API key.

The static snapshot was captured on **2026-08-02**. See [`docs/data-sources.md`](docs/data-sources.md) for provenance and freshness limits.

## Stack

- Vite + React 19 + TypeScript
- Tailwind CSS 4
- shadcn/ui primitives
- MapLibre GL JS + OpenFreeMap vector tiles
- Vitest + Testing Library
- Playwright + axe-core

## Run locally

```bash
bun install
bun run dev
```

Open the URL printed by Vite. No environment variables are required.

## Quality commands

```bash
bun run lint
bun run typecheck
bun run test:run
bun run test:e2e
bun run build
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
- `src/components/map/`: MapLibre lifecycle and accessible company markers.
- `src/components/jobs/`: result cards, company groups, empty state, and details.
- `src/components/layout/`: separate desktop and mobile compositions, including the persistent desktop map/detail split.
- `src/components/ui/`: shadcn-owned primitive source.

## Deliberate constraints

Commute estimates, office-attendance schedules, building search, saved jobs, advanced filters, automated data refresh, and five-borough coverage are deferred. Unknown salary, team, and policy data is omitted rather than inferred.
