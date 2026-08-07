import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { atomicWriteJson } from './atomic-write'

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
] as const

type Args = {
  collection: string
  maxPages: number
  maxRows: number
  output: string
  runDate: string
  manifest: string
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
    manifest: argument('--manifest') ?? 'data/curation/manifest.json',
  }
}

async function verifyManifestPin(options: Args): Promise<void> {
  const value: unknown = JSON.parse(await readFile(options.manifest, 'utf8'))
  if (typeof value !== 'object' || value === null || !('commonCrawl' in value)) {
    throw new Error('Curation manifest has no Common Crawl pin')
  }
  const commonCrawl = value.commonCrawl
  if (
    typeof commonCrawl !== 'object' ||
    commonCrawl === null ||
    !('bounds' in commonCrawl) ||
    !('collection' in commonCrawl)
  ) {
    throw new Error('Curation manifest Common Crawl pin is invalid')
  }
  const bounds = commonCrawl.bounds
  if (
    typeof bounds !== 'object' ||
    bounds === null ||
    !('maxPagesPerProvider' in bounds) ||
    !('maxAcceptedTenantsPerProvider' in bounds) ||
    commonCrawl.collection !== options.collection ||
    bounds.maxPagesPerProvider !== options.maxPages ||
    bounds.maxAcceptedTenantsPerProvider !== options.maxRows ||
    !('runDate' in value) ||
    value.runDate !== options.runDate
  ) {
    throw new Error('Common Crawl arguments do not match the curation manifest pin')
  }
}

async function fetchPage(url: string): Promise<string> {
  let lastStatus = 0
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(url, { headers: { 'User-Agent': 'JobOnAMap-curation/1.0' } })
    if (response.ok) {
      const body = await response.text()
      try {
        for (const line of body.split('\n')) if (line) JSON.parse(line)
        return body
      } catch {
        lastStatus = response.status
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt))
        continue
      }
    }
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
  if (url.username || url.password) return undefined
  if (!hosts.has(url.hostname.toLowerCase())) return undefined
  const tenant = url.pathname.split('/').filter(Boolean)[0]
  return tenant && /^[a-z0-9_-]+$/i.test(tenant) ? tenant : undefined
}

async function main(): Promise<void> {
  const options = args()
  await verifyManifestPin(options)
  const tenants = new Map<string, { provider: string; tenant: string }>()
  const truncatedProviders: string[] = []

  for (const definition of PROVIDERS) {
    let acceptedTenants = 0
    let truncated = false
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
        if (tenants.has(key)) continue
        tenants.set(key, { provider: definition.provider, tenant })
        acceptedTenants += 1
        if (acceptedTenants >= options.maxRows) {
          truncated = true
          break
        }
      }
      if (truncated) break
    }
    if (truncated) truncatedProviders.push(definition.provider)
  }

  const candidates = [...tenants.values()]
    .map((candidate) => ({
      provider: candidate.provider,
      tenant: candidate.tenant,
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
    boundedAt: {
      maxPagesPerProvider: options.maxPages,
      maxAcceptedTenantsPerProvider: options.maxRows,
      truncatedProviders,
    },
    candidateCount: candidates.length,
    candidatesSha256: createHash('sha256').update(canonical).digest('hex'),
    candidates,
  }
  await atomicWriteJson(options.output, output)
  console.info(JSON.stringify({ output: options.output, candidateCount: candidates.length }))
}

await main()
