import { createFeedStreamAccumulator } from '../src/data/feed/validation'

type Fetch = typeof fetch

export type JobsRefreshLocalOptions = {
  origin?: string
  timeoutMs?: number
  intervalMs?: number
  fetch?: Fetch
  wait?: (milliseconds: number) => Promise<void>
}

type RefreshResponse = {
  runId?: unknown
}

function parseArgs(argv: readonly string[]): JobsRefreshLocalOptions {
  const options: JobsRefreshLocalOptions = {}
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--origin') options.origin = argv[++index]
    else if (arg === '--timeout-ms') options.timeoutMs = Number(argv[++index])
    else if (arg === '--interval-ms') options.intervalMs = Number(argv[++index])
    else throw new Error(`Unsupported argument: ${arg}`)
  }
  return options
}

function cleanOrigin(value: string | undefined): string {
  const origin = value ?? process.env.JOBS_REFRESH_ORIGIN ?? 'http://localhost:5173'
  const url = new URL(origin)
  return url.origin
}

async function readJson(response: Response): Promise<RefreshResponse> {
  const value = await response.json()
  if (typeof value !== 'object' || value === null) throw new Error('Refresh response must be an object')
  return value as RefreshResponse
}

function feedRecords(body: string): unknown[] {
  return body
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as unknown)
}

export async function runJobsRefreshLocal(options: JobsRefreshLocalOptions = {}): Promise<string> {
  const fetchImpl = options.fetch ?? fetch
  const wait = options.wait ?? ((milliseconds) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)))
  const origin = cleanOrigin(options.origin)
  const timeoutMs = options.timeoutMs ?? Number(process.env.JOBS_REFRESH_TIMEOUT_MS ?? 120_000)
  const intervalMs = options.intervalMs ?? Number(process.env.JOBS_REFRESH_INTERVAL_MS ?? 2_000)
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('timeoutMs must be positive')
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) throw new Error('intervalMs must be positive')

  const refresh = await fetchImpl(`${origin}/api/jobs/refresh`, { method: 'POST' })
  if (!refresh.ok) throw new Error(`Refresh request failed with HTTP ${refresh.status}`)
  const refreshBody = await readJson(refresh)
  if (typeof refreshBody.runId !== 'string' || refreshBody.runId.length === 0) {
    throw new Error('Refresh response did not include a runId')
  }
  const runId = refreshBody.runId
  const deadline = Date.now() + timeoutMs
  let lastState = 'no feed response'

  while (Date.now() <= deadline) {
    const feed = await fetchImpl(`${origin}/api/jobs/feed`)
    if (feed.ok) {
      const feedRun = feed.headers.get('X-Job-Feed-Run')
      const body = await feed.text()
      try {
        const records = feedRecords(body)
        const stream = createFeedStreamAccumulator()
        for (const record of records) stream.accept(record)
        const parsed = stream.finish()
        const companyCount =
          parsed.terminal.type === 'completion' ? parsed.terminal.companyCount : parsed.companies.length
        const completed = parsed.terminal.type === 'completion'
        if (
          feed.status === 200 &&
          feedRun === runId &&
          parsed.header.runId === runId &&
          completed &&
          companyCount > 0
        ) {
          return runId
        }
        lastState = `feed HTTP ${feed.status} run=${feedRun ?? 'missing'} header=${parsed.header.runId} terminal=${parsed.terminal.type} companies=${companyCount}`
      } catch (error) {
        lastState = error instanceof Error ? error.message : 'invalid feed response'
      }
    } else {
      lastState = `feed HTTP ${feed.status}`
    }
    await wait(intervalMs)
  }
  throw new Error(`Timed out waiting for published warm feed for run ${runId}: ${lastState}`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runJobsRefreshLocal(parseArgs(process.argv.slice(2)))
    .then((runId) => {
      console.log(JSON.stringify({ status: 'ok', runId }))
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    })
}
