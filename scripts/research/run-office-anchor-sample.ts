import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import {
  officeAnchorInputSchema,
  officeAnchorProposalSchema,
  type OfficeAnchorProposal,
} from '../../research-worker/src/contracts'
import {
  compareGeoclientAddress,
} from '../../research-worker/src/compare/geoclient'
import {
  compareGooglePlace,
} from '../../research-worker/src/compare/google-place'
import type {
  GeoclientComparison,
  GooglePlaceComparison,
} from '../../research-worker/src/compare/contracts'
import type { ResearchMetrics } from '../../research-worker/src/agent'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PORT = 8794
const ORIGIN = `http://127.0.0.1:${PORT}`
const CASES_PATH = path.join(ROOT, 'data/research/office-anchor-sample-cases.json')
const REPORT_PATH = path.join(ROOT, 'docs/research/2026-08-13-office-anchor-workflow-sample.md')
const WORKFLOW_DEADLINE_MS = 10 * 60 * 1_000

const sampleCaseSchema = officeAnchorInputSchema.extend({
  expectedClass: z.enum(['candidate', 'no-candidate', 'unknown']),
  expectedAddress: z.string().optional(),
}).strict()

const sampleFileSchema = z.object({
  schemaVersion: z.literal(1),
  cases: z.array(sampleCaseSchema).min(1),
}).strict()

type SampleCase = z.infer<typeof sampleCaseSchema>
type SkippedComparison = { status: 'skipped'; reason: 'missing-credential' | 'not-a-candidate' }

export type SampleResult = {
  caseId: string
  expectedClass: SampleCase['expectedClass']
  workflowStatus: string
  outcome: OfficeAnchorProposal['status'] | null
  address: string | null
  evidenceCount: number
  sourceDomains: string[]
  google: GooglePlaceComparison | SkippedComparison
  geoclient: GeoclientComparison | SkippedComparison
  modelSteps: number | null
  searchCalls: number | null
  fetchCalls: number | null
  inputTokens: number | null
  outputTokens: number | null
  estimatedCostUsd: number | null
  wallTimeMs: number
  failureCode: string | null
}

export type SampleAggregate = {
  total: number
  completed: number
  outcomes: Record<string, number>
  google: Record<string, number>
  geoclient: Record<string, number>
}

type StatusResponse = {
  runId: string
  status: string
  output?: unknown
  evidence?: Array<{ evidenceId: string; sourceDomain: string; url: string }>
  metrics?: ResearchMetrics
  error?: string
}

function counts(values: readonly string[]): Record<string, number> {
  const result: Record<string, number> = {}
  for (const value of values) result[value] = (result[value] ?? 0) + 1
  return Object.fromEntries(Object.entries(result).sort(([left], [right]) => left.localeCompare(right)))
}

export function aggregateSampleResults(input: readonly SampleResult[]): SampleAggregate {
  const results = [...input].sort((left, right) => left.caseId.localeCompare(right.caseId))
  return {
    total: results.length,
    completed: results.filter(({ workflowStatus }) => workflowStatus === 'complete').length,
    outcomes: counts(results.map(({ outcome }) => outcome ?? 'none')),
    google: counts(results.map(({ google }) => google.status)),
    geoclient: counts(results.map(({ geoclient }) => geoclient.status)),
  }
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return 'not-reported'
  if (typeof value === 'string' || typeof value === 'number') return String(value).replaceAll('|', '\\|')
  return JSON.stringify(value).replaceAll('|', '\\|')
}

function googleCell(value: SampleResult['google']): string {
  if (value.status === 'selected') return `selected:${value.placeId}`
  if (value.status === 'failed') return `failed:${value.code}`
  if (value.status === 'skipped') return `skipped:${value.reason}`
  return value.status
}

function geoclientCell(value: SampleResult['geoclient']): string {
  if (value.status === 'matched') return `matched:${value.borough}`
  if (value.status === 'failed') return `failed:${value.code}`
  if (value.status === 'skipped') return `skipped:${value.reason}`
  return value.status
}

export function renderSampleReport(input: readonly SampleResult[]): string {
  const results = [...input].sort((left, right) => left.caseId.localeCompare(right.caseId))
  const aggregate = aggregateSampleResults(results)
  const rows = results.map((result) => [
    result.caseId,
    result.expectedClass,
    result.workflowStatus,
    result.outcome ?? 'none',
    result.address ?? '',
    result.sourceDomains.join(', '),
    googleCell(result.google),
    geoclientCell(result.geoclient),
    result.searchCalls,
    result.fetchCalls,
    result.inputTokens,
    result.outputTokens,
    result.wallTimeMs,
    result.failureCode ?? '',
  ].map(cell).join(' | '))

  return `# Office Anchor Workflow Sample

**Date:** 2026-08-13

**Status:** Development evidence only. This report does not claim production readiness.

## Aggregate

\`\`\`json
${JSON.stringify(aggregate, null, 2)}
\`\`\`

## Cases

Case | Expected | Workflow | Outcome | Address | Source domains | Google | Geoclient | Searches | Fetches | Input tokens | Output tokens | Wall ms | Failure
--- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---
${rows.join('\n')}

## Notes

- AI Gateway payload logging is disabled by the research Worker request.
- Estimated cost is not reported because the local Workflow status does not expose AI Gateway billing data.
- Missing provider credentials appear as \`missing-credential\`.
- Raw provider responses are not included.
`
}

function stopProcessTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    child.kill('SIGTERM')
  }
}

async function waitForHealth(server: ChildProcess, output: string[]): Promise<void> {
  let lastError: unknown
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Research Worker exited early:\n${output.join('')}`)
    try {
      const response = await fetch(`${ORIGIN}/__dev/health`)
      if (response.ok) return
    } catch (error) {
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`Research Worker did not become ready: ${String(lastError)}\n${output.join('')}`)
}

async function startCase(sample: SampleCase): Promise<string> {
  const { expectedClass: _expectedClass, expectedAddress: _expectedAddress, ...input } = sample
  const response = await fetch(`${ORIGIN}/__dev/address-research`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (response.status !== 202) throw new Error(`Research start returned HTTP ${response.status}: ${await response.text()}`)
  const value = await response.json() as { runId?: unknown }
  if (typeof value.runId !== 'string') throw new Error('Research start did not return a run ID')
  return value.runId
}

function terminal(status: string): boolean {
  return status === 'complete' || status === 'errored' || status === 'terminated'
}

async function waitForWorkflow(runId: string): Promise<StatusResponse> {
  const deadline = Date.now() + WORKFLOW_DEADLINE_MS
  let delay = 250
  while (Date.now() < deadline) {
    const response = await fetch(`${ORIGIN}/__dev/address-research/${encodeURIComponent(runId)}`)
    if (!response.ok) throw new Error(`Research status returned HTTP ${response.status}: ${await response.text()}`)
    const value = await response.json() as StatusResponse
    if (terminal(value.status)) return value
    await new Promise((resolve) => setTimeout(resolve, delay))
    delay = Math.min(delay * 2, 5_000)
  }
  throw new Error(`Research Workflow ${runId} exceeded its bounded deadline`)
}

async function compareProviders(
  sample: SampleCase,
  proposal: OfficeAnchorProposal | null,
): Promise<{
  google: GooglePlaceComparison | SkippedComparison
  geoclient: GeoclientComparison | SkippedComparison
}> {
  if (proposal?.status !== 'candidate') {
    return {
      google: { status: 'skipped', reason: 'not-a-candidate' },
      geoclient: { status: 'skipped', reason: 'not-a-candidate' },
    }
  }

  const googleKey = process.env.GOOGLE_PLACES_API_KEY?.trim()
  const geoclientKey = (
    process.env.NYC_GEOCLIENT_SUBSCRIPTION_KEY ?? process.env.NYC_GEOCLIENT_API_KEY
  )?.trim()

  return {
    google: googleKey
      ? await compareGooglePlace({
          apiKey: googleKey,
          companyName: sample.companyName,
          researchedAddress: proposal.address,
        })
      : { status: 'skipped', reason: 'missing-credential' },
    geoclient: geoclientKey
      ? await compareGeoclientAddress({
          subscriptionKey: geoclientKey,
          researchedAddress: proposal.address,
        })
      : { status: 'skipped', reason: 'missing-credential' },
  }
}

async function runCase(sample: SampleCase): Promise<SampleResult> {
  const startedAt = Date.now()
  try {
    const runId = await startCase(sample)
    const status = await waitForWorkflow(runId)
    const proposal = status.output === undefined
      ? null
      : officeAnchorProposalSchema.parse(status.output)
    const comparison = await compareProviders(sample, proposal)
    const evidence = status.evidence ?? []
    return {
      caseId: sample.caseId,
      expectedClass: sample.expectedClass,
      workflowStatus: status.status,
      outcome: proposal?.status ?? null,
      address: proposal?.status === 'candidate' ? proposal.address : null,
      evidenceCount: evidence.length,
      sourceDomains: [...new Set(evidence.map(({ sourceDomain }) => sourceDomain))].sort(),
      google: comparison.google,
      geoclient: comparison.geoclient,
      modelSteps: status.metrics?.modelSteps ?? null,
      searchCalls: status.metrics?.searchCalls ?? null,
      fetchCalls: status.metrics?.fetchCalls ?? null,
      inputTokens: status.metrics?.inputTokens ?? null,
      outputTokens: status.metrics?.outputTokens ?? null,
      estimatedCostUsd: null,
      wallTimeMs: Date.now() - startedAt,
      failureCode: status.error ?? null,
    }
  } catch (error) {
    return {
      caseId: sample.caseId,
      expectedClass: sample.expectedClass,
      workflowStatus: 'harness-error',
      outcome: null,
      address: null,
      evidenceCount: 0,
      sourceDomains: [],
      google: { status: 'skipped', reason: 'not-a-candidate' },
      geoclient: { status: 'skipped', reason: 'not-a-candidate' },
      modelSteps: null,
      searchCalls: null,
      fetchCalls: null,
      inputTokens: null,
      outputTokens: null,
      estimatedCostUsd: null,
      wallTimeMs: Date.now() - startedAt,
      failureCode: error instanceof Error ? error.message.slice(0, 200) : 'unknown-harness-error',
    }
  }
}

export async function runSample(): Promise<void> {
  const sampleFile = sampleFileSchema.parse(JSON.parse(await readFile(CASES_PATH, 'utf8')))
  const selectedCaseId = process.env.RESEARCH_CASE_ID?.trim()
  const cases = selectedCaseId
    ? sampleFile.cases.filter(({ caseId }) => caseId === selectedCaseId)
    : sampleFile.cases
  if (cases.length === 0) throw new Error(`Unknown research case: ${selectedCaseId}`)
  const serverOutput: string[] = []
  const server = spawn(
    'bunx',
    [
      'wrangler',
      'dev',
      '--config',
      'research-worker/wrangler.dev.jsonc',
      '--ip',
      '127.0.0.1',
      '--port',
      String(PORT),
    ],
    {
      cwd: ROOT,
      detached: true,
      env: { ...process.env, CI: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  server.stdout?.on('data', (chunk) => serverOutput.push(String(chunk)))
  server.stderr?.on('data', (chunk) => serverOutput.push(String(chunk)))

  try {
    await waitForHealth(server, serverOutput)
    const results: SampleResult[] = []
    for (const sample of cases) results.push(await runCase(sample))

    const temporaryPath = path.join(os.tmpdir(), `joam-office-anchor-sample-${Date.now()}.json`)
    await writeFile(temporaryPath, `${JSON.stringify(results, null, 2)}\n`)
    await mkdir(path.dirname(REPORT_PATH), { recursive: true })
    await writeFile(REPORT_PATH, renderSampleReport(results))
    console.info(JSON.stringify({
      status: 'complete',
      reportPath: REPORT_PATH,
      temporaryResultPath: temporaryPath,
      aggregate: aggregateSampleResults(results),
    }))
  } finally {
    stopProcessTree(server)
  }
}

if (import.meta.main) await runSample()
