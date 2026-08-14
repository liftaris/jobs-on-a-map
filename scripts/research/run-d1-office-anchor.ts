const DEFAULT_ORIGIN = 'http://127.0.0.1:5173'
const DEFAULT_DEADLINE_MS = 10 * 60 * 1000
const POLL_INTERVAL_MS = 2_000

type StartResponse = {
  status: string
  runId?: string
  run?: {
    id: string
    companyId: string
    state: string
    terminalCode: string | null
  }
  candidate?: { companyId: string }
}

type StatusResponse = {
  run: {
    id: string
    companyId: string
    state: string
    terminalCode: string | null
  }
  proposal: null | {
    address: string
    claimedConfidence: string
    evidence: Array<{ evidenceId: string; url: string; sourceDomain: string }>
  }
}

type DriverOptions = {
  origin: string
  token: string
  companyId?: string
  deadlineMilliseconds: number
  fetcher?: typeof fetch
  now?: () => number
  sleep?: (milliseconds: number) => Promise<void>
}

function parseArgs(argv: readonly string[]): { origin: string; companyId?: string; deadlineMilliseconds: number } {
  let origin = DEFAULT_ORIGIN
  let companyId: string | undefined
  let deadlineMilliseconds = DEFAULT_DEADLINE_MS
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index]
    const next = argv[index + 1]
    if (value === '--origin' && next !== undefined) {
      origin = next
      index += 1
    } else if (value === '--company-id' && next !== undefined) {
      companyId = next
      index += 1
    } else if (value === '--deadline-ms' && next !== undefined) {
      deadlineMilliseconds = Number(next)
      index += 1
    } else {
      throw new Error('Unknown argument')
    }
  }
  if (!Number.isSafeInteger(deadlineMilliseconds) || deadlineMilliseconds <= 0) {
    throw new Error('Invalid deadline')
  }
  return { origin, companyId, deadlineMilliseconds }
}

async function requestJson<T>(
  url: string,
  init: RequestInit,
  fetcher: typeof fetch,
): Promise<T> {
  const response = await fetcher(url, init)
  if (!response.ok) throw new Error(`Request failed with HTTP ${response.status}`)
  return response.json() as Promise<T>
}

export function renderDriverResult(value: StatusResponse): string {
  return JSON.stringify({
    runId: value.run.id,
    companyId: value.run.companyId,
    state: value.run.state,
    terminalCode: value.run.terminalCode,
    proposal: value.proposal,
  }, null, 2)
}

export async function runD1OfficeAnchorResearch(options: DriverOptions): Promise<StatusResponse> {
  const fetcher = options.fetcher ?? fetch
  const now = options.now ?? (() => Date.now())
  const sleep = options.sleep ?? ((milliseconds) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)))
  const headers = {
    Authorization: `Bearer ${options.token}`,
    'Content-Type': 'application/json',
  }
  const start = await requestJson<StartResponse>(`${options.origin}/api/local/office-anchor-research/start`, {
    method: 'POST',
    headers,
    body: JSON.stringify(options.companyId === undefined ? {} : { companyId: options.companyId }),
  }, fetcher)
  const runId = start.run?.id ?? start.runId
  if (runId === undefined) throw new Error(`Research did not start: ${start.status}`)

  const deadline = now() + options.deadlineMilliseconds
  while (true) {
    const status = await requestJson<StatusResponse>(
      `${options.origin}/api/local/office-anchor-research/status?runId=${encodeURIComponent(runId)}`,
      { headers },
      fetcher,
    )
    if (
      status.run.state === 'pending-review' ||
      status.run.state === 'closed'
    ) {
      return status
    }
    if (now() >= deadline) throw new Error('Research polling timed out')
    await sleep(POLL_INTERVAL_MS)
  }
}

async function main(): Promise<void> {
  const token = process.env.OFFICE_ANCHOR_RESEARCH_TOKEN
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error('OFFICE_ANCHOR_RESEARCH_TOKEN is required')
  }
  const args = parseArgs(process.argv.slice(2))
  const result = await runD1OfficeAnchorResearch({ ...args, token })
  console.log(renderDriverResult(result))
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Research driver failed')
    process.exitCode = 1
  })
}
