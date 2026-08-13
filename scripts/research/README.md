# Office anchor research sample

This harness runs the development-only Cloudflare Think Workflow against a small office-address sample.

## Standard tests

```bash
bun run test:research
```

These tests use scripted provider fixtures. They make no model, search, Google, or Geoclient request.

## Live sample

```bash
bun run research:sample
```

Run one case during setup:

```bash
RESEARCH_CASE_ID=control-airtable bun run research:sample
```

The command starts a local Wrangler Worker. The AI binding runs remotely through the configured Cloudflare account.

Optional provider comparisons use these environment variables:

```text
GOOGLE_PLACES_API_KEY
NYC_GEOCLIENT_SUBSCRIPTION_KEY
```

The command does not deploy a Worker. It does not write D1 or KV.

It writes bounded aggregate evidence to:

```text
docs/research/2026-08-13-office-anchor-workflow-sample.md
```

Raw provider responses are not written to the repository.
