import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'

const PROVIDERS = [
  {
    provider: 'greenhouse',
    pattern: 'job-boards.greenhouse.io/*',
    hosts: new Set(['job-boards.greenhouse.io']),
  },
  {
    provider: 'ashby',
    pattern: 'jobs.ashbyhq.com/*',
    hosts: new Set(['jobs.ashbyhq.com']),
  },
  {
    provider: 'lever',
    pattern: 'jobs.lever.co/*',
    hosts: new Set(['jobs.lever.co']),
  },
] as const

type Args = {
  collection: string
  maxPages: number
  maxRows: number
  output: string
  runDate: string
}

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  return index < 0 ? undefined : process.argv[index + 1]
}

function positiveInteger(value: string | undefined, fallback: number, label: string): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`${label} must be positive`)
  return parsed
}

function args(): Args {
  const output = argument('--output')
  const runDate = argument('--run-date')
  if (!output || !runDate || !/^\d{4}-\d{2}-\d{2}$/.test(runDate)) {
    throw new Error(
      'Usage: bun discover-common-crawl.ts --output <json> --run-date YYYY-MM-DD [--collection CC-MAIN-2026-30] [--max-pages 1] [--max-rows 5000]',
    )
  }
  return {
    collection: argument('--collection') ?? 'CC-MAIN-2026-30',
    maxPages: positiveInteger(argument('--max-pages'), 1, 'max-pages'),
    maxRows: positiveInteger(argument('--max-rows'), 5_000, 'max-rows'),
    output,
    runDate,
  }
}

async function fetchPage(url: string): Promise<string> {
  let lastStatus = 0
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(url, { headers: { 'User-Agent': 'JobOnAMap-curation/1.0' } })
    if (response.ok) return response.text()
    lastStatus = response.status
    if (![429, 502, 503, 504].includes(response.status)) break
    await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt))
  }
  throw new Error(`Common Crawl query failed with HTTP ${lastStatus}`)
}

function tenantFromUrl(value: string, hosts: ReadonlySet<string>): string | undefined {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if (!hosts.has(url.hostname.toLowerCase())) return undefined
  const tenant = url.pathname.split('/').filter(Boolean)[0]
  return tenant && /^[a-z0-9_-]+$/i.test(tenant) ? tenant : undefined
}

async function main(): Promise<void> {
  const options = args()
  const tenants = new Map<string, { provider: string; tenant: string; sourceUrls: Set<string> }>()
  let acceptedRows = 0

  outer: for (const definition of PROVIDERS) {
    for (let page = 0; page < options.maxPages; page += 1) {
      const query = new URLSearchParams({
        url: definition.pattern,
        output: 'json',
        filter: 'status:200',
        page: String(page),
      })
      const body = await fetchPage(
        `https://index.commoncrawl.org/${options.collection}-index?${query}`,
      )
      for (const line of body.split('\n')) {
        if (!line) continue
        const row: unknown = JSON.parse(line)
        if (typeof row !== 'object' || row === null || !('url' in row) || typeof row.url !== 'string') {
          continue
        }
        const tenant = tenantFromUrl(row.url, definition.hosts)
        if (!tenant) continue
        const key = `${definition.provider}:${tenant.toLowerCase()}`
        const current = tenants.get(key) ?? {
          provider: definition.provider,
          tenant,
          sourceUrls: new Set<string>(),
        }
        if (current.sourceUrls.size < 3) current.sourceUrls.add(row.url)
        tenants.set(key, current)
        acceptedRows += 1
        if (acceptedRows >= options.maxRows) break outer
      }
    }
  }

  const candidates = [...tenants.values()]
    .map((candidate) => ({
      provider: candidate.provider,
      tenant: candidate.tenant,
      sourceUrls: [...candidate.sourceUrls].toSorted(),
    }))
    .toSorted(
      (left, right) =>
        left.provider.localeCompare(right.provider) || left.tenant.localeCompare(right.tenant),
    )
  const canonical = JSON.stringify(candidates)
  const output = {
    schemaVersion: 1,
    runDate: options.runDate,
    collection: options.collection,
    boundedAt: { maxPagesPerProvider: options.maxPages, maxAcceptedRows: options.maxRows },
    candidateCount: candidates.length,
    candidatesSha256: createHash('sha256').update(canonical).digest('hex'),
    candidates,
  }
  await writeFile(options.output, `${JSON.stringify(output, null, 2)}\n`)
  console.info(JSON.stringify({ output: options.output, candidateCount: candidates.length }))
}

await main()
