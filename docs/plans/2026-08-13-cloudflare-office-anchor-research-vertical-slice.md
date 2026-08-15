# Cloudflare Office Anchor Research Vertical Slice Implementation Plan

**Status:** Historical development-slice plan. The private Think Workflow survived, but the no-D1 boundary and the production-placement role proposed for Google/Geoclient comparison were superseded by `docs/plans/2026-08-14-d1-office-anchor-research-hookup.md` and optional Census placement. The explicit `research:sample` comparison remains development evidence.

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Build and exercise one address-specific Cloudflare Think Workflow that finds an evidence-backed NYC office address and compares Google Place ID and NYC Geoclient results.

**Architecture:** A separate research Worker owns one run-specific Think Agent and one `OfficeAnchorResearchWorkflow`. The Agent uses two bounded tools: OpenAI native web search through Cloudflare AI Gateway and evidence fetch. The first pass has no D1, KV, Queue, publication, or user-interface integration.

**Tech Stack:** TypeScript 6, Bun, Cloudflare Workers, Workflows, Agents SDK, `@cloudflare/think`, OpenAI Responses native web search, AI Gateway, Workers Vitest, Zod 4.

**Source design:** `docs/superpowers/specs/2026-08-13-cloudflare-office-anchor-research-vertical-slice-design.md`

---

## Scope rules

- Get the vertical slice working before production hardening.
- Keep the research Worker separate from the JOAM application Worker.
- Do not add D1, KV, Queue, Assets, or publication bindings to the research Worker.
- Do not add logo, building-name, or generic enrichment code.
- Do not add production outboxes, leases, cooldowns, revision tables, or user-interface changes.
- Do not deploy or provision Cloudflare resources without Kaio's approval.
- Keep standard tests credential-free and network-free.
- Use live provider calls only in the explicit sample command.

---

### Task 1: Add the isolated research Worker scaffold

**Objective:** Add a compilable private Worker with pinned Think dependencies and separate development and production entry points.

**Files:**

- Modify: `package.json`
- Modify: `bun.lock`
- Modify: `tsconfig.json`
- Create: `tsconfig.research.json`
- Create: `research-worker/wrangler.jsonc`
- Create: `research-worker/wrangler.dev.jsonc`
- Create: `research-worker/worker-configuration.d.ts`
- Create: `vitest.research.config.ts`

**Step 1: Add the package scripts and pinned dependencies**

Add these scripts:

```json
{
  "research:dev": "wrangler dev --config research-worker/wrangler.dev.jsonc",
  "research:types": "wrangler types research-worker/worker-configuration.d.ts --config research-worker/wrangler.dev.jsonc --include-runtime false",
  "research:types:check": "wrangler types research-worker/worker-configuration.d.ts --config research-worker/wrangler.dev.jsonc --include-runtime false --check",
  "research:dry-run": "wrangler deploy --dry-run --config research-worker/wrangler.jsonc",
  "test:research": "NODE_ENV=test vitest run --config vitest.research.config.ts"
}
```

Pin these packages:

```json
{
  "@cloudflare/think": "0.15.1",
  "agents": "0.20.1",
  "ai": "^7.0.0",
  "zod": "^4.4.3"
}
```

Run:

```bash
bun install
```

Expected: install succeeds and `bun.lock` records the exact Think and Agents versions.

**Step 2: Create the production Worker configuration**

Use these bindings:

```jsonc
{
  "$schema": "../node_modules/wrangler/config-schema.json",
  "name": "joam-office-anchor-research",
  "main": "src/index.ts",
  "compatibility_date": "2026-08-13",
  "compatibility_flags": ["nodejs_compat"],
  "workers_dev": false,
  "preview_urls": false,
  "ai": { "binding": "AI", "remote": true },
  "durable_objects": {
    "bindings": [
      {
        "name": "OfficeAnchorResearchAgent",
        "class_name": "OfficeAnchorResearchAgent"
      }
    ]
  },
  "workflows": [
    {
      "name": "joam-office-anchor-research",
      "binding": "OFFICE_ANCHOR_WORKFLOW",
      "class_name": "OfficeAnchorResearchWorkflow"
    }
  ],
  "migrations": [
    {
      "tag": "v1",
      "new_sqlite_classes": ["OfficeAnchorResearchAgent"]
    }
  ]
}
```

The production entry point will not expose a fetch route. Task 4 adds both entry points after the Agent and Workflow exist.

**Step 3: Create the development Worker configuration and entry point**

Use the same AI, Durable Object, Workflow, and migration bindings. Change the Worker name and main module:

```jsonc
{
  "name": "joam-office-anchor-research-dev",
  "main": "src/dev.ts"
}
```

`research-worker/src/dev.ts` will later own the manual development routes. The production entry point will not import or route those handlers.

**Step 4: Add the research TypeScript project**

Extend `agents/tsconfig`. Include only `research-worker/**/*.ts` and its generated binding declarations. Add the project to the root `tsconfig.json` references.

**Step 5: Generate and verify bindings**

Run:

```bash
bun run research:types
bun run research:types:check
```

Expected: generated types include `AI`, `OfficeAnchorResearchAgent`, and `OFFICE_ANCHOR_WORKFLOW`. Task 4 runs the first bundle and full type check after the implementation classes exist.

**Step 6: Commit**

```bash
git add package.json bun.lock tsconfig.json tsconfig.research.json vitest.research.config.ts research-worker/wrangler.jsonc research-worker/wrangler.dev.jsonc research-worker/worker-configuration.d.ts

git commit -m "build(research): scaffold the office anchor Worker"
```

---

### Task 2: Define the input, output, and prompt contracts

**Objective:** Make the research request and terminal result strict, bounded, and easy to test.

**Files:**

- Create: `research-worker/src/contracts.ts`
- Create: `research-worker/src/prompt.ts`
- Create: `research-worker/src/contracts.test.ts`
- Create: `research-worker/src/prompt.test.ts`

**Step 1: Write failing contract tests**

Test these cases:

- accepts one bounded company input;
- accepts a missing domain;
- rejects extra root keys;
- rejects empty names and overlong strings;
- rejects non-HTTPS job URLs;
- limits aliases, job URLs, and location labels;
- accepts each terminal result variant;
- rejects coordinates, Place IDs, URLs, raw text, and extra fields in the model result;
- requires one to three evidence IDs for a candidate.

Run:

```bash
bun run test:research -- research-worker/src/contracts.test.ts
```

Expected: FAIL because the contract module does not exist.

**Step 2: Implement the strict Zod contracts**

Use an input schema with this shape:

```ts
{
  companyName: string
  knownDomain?: string
  knownAliases: string[]
  canonicalJobUrls: string[]
  observedNycLocationLabels: string[]
  caseId: string
}
```

Use a discriminated terminal union:

```ts
{ status: 'candidate'; address: string; evidenceIds: string[]; claimedConfidence: 'likely' | 'corroborated' | 'verified' }
{ status: 'no-result'; reasonCode: string }
{ status: 'ambiguous'; reasonCode: string }
{ status: 'blocked'; reasonCode: string }
{ status: 'budget-exhausted'; reasonCode: string }
```

Use closed reason-code enums. Do not permit free-form errors.

**Step 3: Write failing prompt tests**

Assert that the prompt includes:

- the bounded company context;
- exact NYC office goal;
- evidence priority;
- job-location, venue, registered-agent, mailbox, personal-address, and same-name exclusions;
- prompt-injection warning;
- unresolved-over-guessing rule;
- one typed completion requirement.

Do not assert full prompt copy.

Run:

```bash
bun run test:research -- research-worker/src/prompt.test.ts
```

Expected: FAIL because the prompt builder does not exist.

**Step 4: Implement the prompt builder**

Keep the prompt short. Serialize only the validated input. Do not include secrets, run tokens, or provider configuration.

**Step 5: Run tests and commit**

```bash
bun run test:research -- research-worker/src/contracts.test.ts research-worker/src/prompt.test.ts

git add research-worker/src/contracts.ts research-worker/src/prompt.ts research-worker/src/contracts.test.ts research-worker/src/prompt.test.ts

git commit -m "feat(research): define the office anchor contract"
```

Expected: all focused tests pass.

---

### Task 3: Add bounded AI Gateway native web search and evidence fetch

**Objective:** Give the Agent two small tools that nominate and read public evidence.

**Files:**

- Create: `research-worker/src/search.ts`
- Create: `research-worker/src/search.test.ts`
- Create: `research-worker/src/evidence.ts`
- Create: `research-worker/src/evidence.test.ts`

**Step 1: Write failing search parser tests**

Use a fixture that matches an OpenAI Responses API result with `url_citation` annotations.

Test:

- reads the title and canonical URL from citations;
- uses only the bounded citation title as the discovery extract;
- assigns deterministic opaque evidence IDs;
- deduplicates repeated canonical URLs;
- rejects malformed responses and responses with no usable citations;
- never returns the raw gateway response.

Run:

```bash
bun run test:research -- research-worker/src/search.test.ts
```

Expected: FAIL because the search parser does not exist.

**Step 2: Implement the AI Gateway native-search adapter**

Call:

```ts
env.AI.run(
  'openai/gpt-4o-mini',
  {
    input: boundedSearchPrompt,
    max_output_tokens: 1200,
    max_tool_calls: 1,
    tools: [{ type: 'web_search_preview' }],
  },
  { gateway: { id: 'default', collectLog: false, requestTimeoutMs: 30_000 } },
)
```

Treat the result as `unknown`. Keep only bounded `url_citation` titles and HTTPS URLs. Return only normalized evidence candidates.

Limit one search result set to ten unique URLs.

**Step 3: Write failing evidence fetch tests**

Test:

- accepts an evidence ID from the current Agent ledger;
- rejects an unknown ID;
- accepts HTTPS only;
- rejects credentials, IP literals, localhost, unsafe schemes, and nonstandard ports;
- stops after the redirect limit;
- rejects binary content and oversized responses;
- strips scripts, styles, forms, comments, and tags;
- returns bounded plain text and canonical URL;
- maps network and provider errors to small error codes.

Run:

```bash
bun run test:research -- research-worker/src/evidence.test.ts
```

Expected: FAIL because the evidence module does not exist.

**Step 4: Implement the evidence ledger and fetcher**

Keep the Agent ledger address-specific:

```text
evidence_id
url
title
source_domain
created_at
```

Store the mapping in the run-specific Agent SQLite database. Do not store raw search responses or fetched pages in the custom table.

The fetcher receives an ID and a lookup function. It never accepts a model-provided URL.

**Step 5: Run tests and commit**

```bash
bun run test:research -- research-worker/src/search.test.ts research-worker/src/evidence.test.ts

git add research-worker/src/search.ts research-worker/src/search.test.ts research-worker/src/evidence.ts research-worker/src/evidence.test.ts

git commit -m "feat(research): add bounded web evidence tools"
```

Expected: all focused tests pass without network access.

---

### Task 4: Connect Think, Workflow, and development routes

**Objective:** Run the real tool loop through `ThinkWorkflow.step.prompt()` and expose local start and status routes.

**Files:**

- Create: `research-worker/src/agent.ts`
- Create: `research-worker/src/workflow.ts`
- Create: `research-worker/src/runtime-policy.ts`
- Create: `research-worker/src/runtime-policy.test.ts`
- Create: `research-worker/src/index.ts`
- Create: `research-worker/src/dev.ts`

**Step 1: Write failing runtime-policy tests**

Test that the turn policy sets:

```text
active tools: search_web, fetch_evidence
max steps: 6
reasoning delivery: false
provider retries: 0
```

Test that the tool guard blocks every other tool name.

Run:

```bash
bun run test:research -- research-worker/src/runtime-policy.test.ts
```

Expected: FAIL because the policy module does not exist.

**Step 2: Implement `OfficeAnchorResearchAgent`**

The Agent must:

- return `openai/gpt-5.6-luna` from `getModel()` through the `default` AI Gateway's direct provider path;
- disable AI Gateway payload log collection for the model request;
- set OpenAI reasoning effort to `none` because Luna's Chat Completions surface cannot combine reasoning effort with Think function tools;
- set `workspaceBash = false`;
- set `includeMcpTools = false`;
- expose only `search_web` and `fetch_evidence` from `getTools()`;
- restrict `activeTools` in `beforeTurn()`;
- block unknown tools in `beforeToolCall()`;
- keep a maximum of six model steps;
- disable reasoning delivery;
- enforce two search calls and four evidence fetches with run-local durable counters;
- create and query its small evidence ledger;
- start the Workflow with a caller-supplied run ID.

Use one Agent name for one run.

**Step 3: Implement `OfficeAnchorResearchWorkflow`**

Use one prompt step:

```ts
return step.prompt('research-office-anchor', {
  prompt: buildOfficeAnchorPrompt(event.payload),
  output: officeAnchorProposalSchema,
  timeout: '10 minutes',
})
```

Do not add approval, publication, D1, or cleanup steps in the first pass.

**Step 4: Implement the development routes**

`POST /__dev/address-research`:

- validates the input;
- creates one run ID;
- uses the same ID for the Agent and Workflow;
- returns `{ runId }`.

`GET /__dev/address-research/:runId`:

- reads the Workflow instance status from `OFFICE_ANCHOR_WORKFLOW`;
- returns only status, bounded output, and generic error information.

`GET /__dev/health` returns a small ready response. It does not call AI or start a Workflow.

All other routes return 404.

The production `research-worker/src/index.ts` exports the classes and a private service entry point. It must not expose these fetch routes.

**Step 5: Verify compile and dry run**

```bash
bun run test:research -- research-worker/src/runtime-policy.test.ts
bun run research:types:check
bun run research:dry-run
bun run typecheck
```

Expected: tests and builds pass.

**Step 6: Commit**

```bash
git add research-worker/src/agent.ts research-worker/src/workflow.ts research-worker/src/runtime-policy.ts research-worker/src/runtime-policy.test.ts research-worker/src/index.ts research-worker/src/dev.ts

git commit -m "feat(research): run office research through Think Workflow"
```

---

### Task 5: Add Google Place ID and NYC Geoclient comparison clients

**Objective:** Compare the typed address proposal with Google and Geoclient without changing application state.

**Files:**

- Create: `research-worker/src/compare/google-place.ts`
- Create: `research-worker/src/compare/google-place.test.ts`
- Create: `research-worker/src/compare/geoclient.ts`
- Create: `research-worker/src/compare/geoclient.test.ts`
- Create: `research-worker/src/compare/contracts.ts`

**Step 1: Write failing Google comparison tests**

Test:

- selected Place ID;
- no match;
- ambiguous match;
- provider error;
- timeout;
- oversized response;
- output contains only Place ID, match class, and generic metadata;
- no Google address, coordinate, component, name, rating, photo, or raw response survives.

Run:

```bash
bun run test:research -- research-worker/src/compare/google-place.test.ts
```

Expected: FAIL because the comparison client does not exist.

**Step 2: Implement the Google comparison client**

Reuse the bounded request and classification patterns from:

- `worker/places/client.ts`
- `worker/places/classification.ts`
- `worker/places/contracts.ts`

Add the researched address to the query. Do not modify the current production Places client for this spike.

Accept `GOOGLE_PLACES_API_KEY` only at the explicit live sample boundary.

**Step 3: Write failing Geoclient tests**

Use a minimal fixture from the documented v2 address response.

Test:

- exact address response;
- borough match;
- invalid address;
- ambiguous or warning response;
- provider error;
- timeout;
- output contains only the comparison fields required by the report;
- raw response is not returned.

Run:

```bash
bun run test:research -- research-worker/src/compare/geoclient.test.ts
```

Expected: FAIL because the Geoclient client does not exist.

**Step 4: Implement the Geoclient comparison client**

Use:

```text
https://api.nyc.gov/geoclient/v2/address
Ocp-Apim-Subscription-Key: <secret>
```

Require the subscription key only for the explicit live sample. Keep storage-rights conclusions out of the client.

Return a bounded comparison result with match class, borough agreement, and coordinate agreement inputs for report aggregation. Do not write provider output to the repository.

**Step 5: Run tests and commit**

```bash
bun run test:research -- research-worker/src/compare/google-place.test.ts research-worker/src/compare/geoclient.test.ts

git add research-worker/src/compare

git commit -m "feat(research): compare office anchor providers"
```

---

### Task 6: Build and run the measurable sample harness

**Objective:** Exercise the complete local Worker and remote AI binding, then produce a bounded review report.

**Files:**

- Create: `data/research/office-anchor-sample-cases.json`
- Create: `scripts/research/run-office-anchor-sample.ts`
- Create: `scripts/research/run-office-anchor-sample.test.ts`
- Create: `scripts/research/README.md`
- Modify: `package.json`
- Create after a successful live run: `docs/research/2026-08-13-office-anchor-workflow-sample.md`

**Step 1: Define the sample cases**

Include a small versioned set:

- two known exact JOAM companies;
- two current centroid or unresolved JOAM companies;
- one same-name negative;
- one job-location-only negative;
- one customer-venue negative;
- one out-of-NYC negative;
- one conflicting-address case.

Use only public company facts already present in the repository or synthetic negative fixtures.

**Step 2: Write failing report-aggregation tests**

Test that the runner:

- starts a run;
- polls without fixed completion sleeps;
- records one terminal outcome per case;
- records model, search, fetch, token, cost, and wall-time fields when available;
- records Google and Geoclient comparison classes;
- never writes raw provider bodies;
- produces stable aggregate tables from randomized input order;
- reports missing credentials as explicit skipped live comparisons.

Run:

```bash
bun run test:research -- scripts/research/run-office-anchor-sample.test.ts
```

Expected: FAIL because the sample runner does not exist.

**Step 3: Implement the sample runner**

Add:

```json
{
  "research:sample": "bun scripts/research/run-office-anchor-sample.ts"
}
```

The runner must:

1. Start `wrangler dev` with `research-worker/wrangler.dev.jsonc`.
2. Wait for a health or route-ready response.
3. Start each case through the development route.
4. Poll Workflow status with a bounded deadline.
5. Run Google comparison when its key exists.
6. Run Geoclient comparison when its key exists.
7. Write a temporary JSON result outside tracked paths.
8. Render the bounded Markdown report.
9. Stop the Worker process in `finally`.

Do not deploy or create remote resources.

**Step 4: Run all deterministic gates**

```bash
bun run test:research
bun run research:types:check
bun run research:dry-run
bun run lint
bun run typecheck
bun run build
```

Expected: all commands pass.

**Step 5: Run the live sample when existing credentials permit it**

```bash
bun run research:sample
```

Expected: the Worker starts, each case reaches a terminal Workflow state, and the report records real output.

If the AI Gateway OpenAI BYOK key, Google credentials, Geoclient credentials, or account configuration are missing, stop. Report the exact blocker. Do not provision or deploy without approval.

**Step 6: Review the report**

The report must answer:

- Did the Agent find supported exact addresses?
- Did negative cases remain unresolved?
- Which bounded queries and citations did each run use?
- Which cited pages were fetched or rejected, and why?
- Which source domains were useful?
- Did Google return one useful Place ID?
- Did Geoclient match or outperform Google?
- What did each supported result cost?
- Which failure classes occurred?

Do not claim production readiness.

**Step 7: Commit**

```bash
git add data/research/office-anchor-sample-cases.json scripts/research package.json
test ! -f docs/research/2026-08-13-office-anchor-workflow-sample.md || git add docs/research/2026-08-13-office-anchor-workflow-sample.md

git commit -m "test(research): exercise the office anchor vertical slice"
```

If the live run is blocked, do not create a fabricated report. Commit only the deterministic harness and its documentation.

---

## Final verification

Run:

```bash
bun run test:research
bun run test
bun run lint
bun run typecheck
bun run build
bun run research:types:check
bun run research:dry-run
git diff --check
git status --short --branch
```

The implementation is complete only when:

- the private research Worker builds;
- the production Worker entry has no development fetch route;
- the Agent has only the two approved model-visible tools;
- the Workflow returns the strict terminal union;
- deterministic tests use no live provider;
- the sample harness can run the complete flow when existing credentials permit it;
- no D1, KV, Queue, publication, or UI code was added for the first pass;
- no TODO, TBD, FIXME, or dead configuration knob remains.
