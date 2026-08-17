import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import {
  officeAnchorInputSchema,
  officeAnchorProposalSchema,
  type OfficeAnchorInput,
  type OfficeAnchorProposal,
} from '../../research-worker/src/contracts'
import { addressesAgree } from '../../research-worker/src/address-match'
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
import type {
  ResearchEvidenceDiagnostic,
  ResearchSearchDiagnostic,
} from '../../research-worker/src/dev-handler'

export type ResearchMetrics = {
  modelSteps: number
  searchCalls: number
  fetchCalls: number
  inputTokens: number
  outputTokens: number
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const PORT = 8794
const ORIGIN = `http://127.0.0.1:${PORT}`
const CASES_PATH = path.join(ROOT, 'data/research/office-anchor-sample-cases.json')
const REPORT_PATH = path.join(ROOT, 'docs/research/2026-08-13-office-anchor-workflow-sample.md')
const WORKFLOW_DEADLINE_MS = 10 * 60 * 1_000
const REQUEST_DEADLINE_MS = 30_000
const PROCESS_STOP_DEADLINE_MS = 5_000

const sampleCaseSchema = officeAnchorInputSchema.extend({
  expectedClass: z.enum(['candidate', 'no-candidate', 'unknown']),
  expectedAddress: z.string().optional(),
  expectedBorough: z.enum(['manhattan', 'brooklyn', 'queens', 'bronx', 'staten-island']).optional(),
  expectedLatitude: z.number().finite().optional(),
  expectedLongitude: z.number().finite().optional(),
}).strict()

const sampleFileSchema = z.object({
  schemaVersion: z.literal(1),
  cases: z.array(sampleCaseSchema).min(1),
}).strict()

export type SampleCase = z.infer<typeof sampleCaseSchema>
type SkippedComparison = { status: 'skipped'; reason: 'missing-credential' | 'not-a-candidate' }

export type SampleResult = {
  caseId: string
  expectedClass: SampleCase['expectedClass']
  expectedAddress: string | null
  workflowStatus: string
  outcome: OfficeAnchorProposal['status'] | null
  reasonCode: string | null
  address: string | null
  addressMatches: boolean | null
  evidenceCount: number
  sourceDomains: string[]
  diagnostics: ResearchEvidenceDiagnostic[]
  searches: ResearchSearchDiagnostic[]
  google: GooglePlaceComparison | SkippedComparison
  geoclient: GeoclientComparison | SkippedComparison
  boroughAgreement: boolean | null
  coordinateDistanceMeters: number | null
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
  quality: {
    addressMatches: number
    addressMismatches: number
    unexpectedCandidates: number
    falseCandidateRate: number | null
    boroughAgreements: number
    boroughDisagreements: number
    geoclientWithin100Meters: number
  }
}

type StatusResponse = {
  runId: string
  status: string
  output?: unknown
  evidence?: Array<{ evidenceId: string; sourceDomain: string; url: string }>
  diagnostics?: ResearchEvidenceDiagnostic[]
  searches?: ResearchSearchDiagnostic[]
  metrics?: ResearchMetrics
  error?: string
}

type ReportCell = string | number | boolean | null | undefined

const researchStartResponseSchema = z.object({
  runId: z.string(),
}).passthrough()

const statusResponseSchema = z.object({
  runId: z.string(),
  status: z.string(),
  output: z.unknown().optional(),
  evidence: z.array(z.object({
    evidenceId: z.string(),
    sourceDomain: z.string(),
    url: z.string(),
  }).passthrough()).optional(),
  diagnostics: z.array(z.object({
    evidenceId: z.string(),
    title: z.string(),
    url: z.string(),
    sourceDomain: z.string(),
    fetchStatus: z.enum(['not-fetched', 'fetched', 'failed']),
    failureCode: z.string().nullable(),
    byteCount: z.number().nullable(),
  }).passthrough()).optional(),
  searches: z.array(z.object({
    sequence: z.number(),
    query: z.string(),
    status: z.enum(['ok', 'failed']),
    resultCount: z.number(),
  }).passthrough()).optional(),
  metrics: z.object({
    modelSteps: z.number(),
    searchCalls: z.number(),
    fetchCalls: z.number(),
    inputTokens: z.number(),
    outputTokens: z.number(),
  }).passthrough().optional(),
  error: z.string().optional(),
}).passthrough() satisfies z.ZodType<StatusResponse>

function counts(values: readonly string[]): Record<string, number> {
  const result: Record<string, number> = {}
  for (const value of values) result[value] = (result[value] ?? 0) + 1
  return Object.fromEntries(Object.entries(result).sort(([left], [right]) => left.localeCompare(right)))
}

export function aggregateSampleResults(input: readonly SampleResult[]): SampleAggregate {
  const results = [...input].sort((left, right) => left.caseId.localeCompare(right.caseId))
  const negativeCases = results.filter(({ expectedClass }) => expectedClass === 'no-candidate')
  const unexpectedCandidates = negativeCases.filter(({ outcome }) => outcome === 'candidate').length
  return {
    total: results.length,
    completed: results.filter(({ workflowStatus }) => workflowStatus === 'complete').length,
    outcomes: counts(results.map(({ outcome }) => outcome ?? 'none')),
    google: counts(results.map(({ google }) => google.status)),
    geoclient: counts(results.map(({ geoclient }) => geoclient.status)),
    quality: {
      addressMatches: results.filter(({ addressMatches }) => addressMatches === true).length,
      addressMismatches: results.filter(({ addressMatches }) => addressMatches === false).length,
      unexpectedCandidates,
      falseCandidateRate: negativeCases.length === 0
        ? null
        : unexpectedCandidates / negativeCases.length,
      boroughAgreements: results.filter(({ boroughAgreement }) => boroughAgreement === true).length,
      boroughDisagreements: results.filter(({ boroughAgreement }) => boroughAgreement === false).length,
      geoclientWithin100Meters: results.filter(({ coordinateDistanceMeters }) => (
        coordinateDistanceMeters !== null && coordinateDistanceMeters <= 100
      )).length,
    },
  }
}

function cell(value: ReportCell): string {
  if (value === null || value === undefined) return 'not-reported'
  return String(value).replaceAll('|', '\\|')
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
    result.reasonCode,
    result.expectedAddress ?? '',
    result.address ?? '',
    result.addressMatches,
    result.evidenceCount,
    result.sourceDomains.join(', '),
    googleCell(result.google),
    geoclientCell(result.geoclient),
    result.searchCalls,
    result.fetchCalls,
    result.modelSteps,
    result.inputTokens,
    result.outputTokens,
    result.estimatedCostUsd,
    result.boroughAgreement,
    result.coordinateDistanceMeters,
    result.wallTimeMs,
    result.failureCode ?? 'none',
  ].map(cell).join(' | '))

  return `# Office Anchor Workflow Sample

**Date:** 2026-08-13

**Status:** Development evidence only. This report does not claim production readiness.

## Aggregate

\`\`\`json
${JSON.stringify(aggregate, null, 2)}
\`\`\`

## Cases

Case | Expected class | Workflow | Outcome | Reason | Expected address | Address | Address match | Evidence | Source domains | Google | Geoclient | Searches | Fetches | Model steps | Input tokens | Output tokens | Estimated cost USD | Borough agreement | Coordinate distance m | Wall ms | Failure
--- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---
${rows.join('\n')}

## Evidence diagnostics

Case | Title | URL | Fetch | Failure | Bytes
--- | --- | --- | --- | --- | ---
${results.flatMap((result) => result.diagnostics.length === 0
  ? [[result.caseId, 'none', 'not-reported', 'not-fetched', null, null].map(cell).join(' | ')]
  : result.diagnostics.map((diagnostic) => [
      result.caseId,
      diagnostic.title,
      diagnostic.url,
      diagnostic.fetchStatus,
      diagnostic.failureCode,
      diagnostic.byteCount,
    ].map(cell).join(' | '))).join('\n')}

## Search diagnostics

Case | Sequence | Query | Status | Results
--- | --- | --- | --- | ---
${results.flatMap((result) => result.searches.length === 0
  ? [[result.caseId, 'none', 'not-reported', 'not-reported', 0].map(cell).join(' | ')]
  : result.searches.map((search) => [
      result.caseId,
      search.sequence,
      search.query,
      search.status,
      search.resultCount,
    ].map(cell).join(' | '))).join('\n')}

## Notes

- The Agent disables AI Gateway payload log collection on each model request. The harness does not change the gateway-wide setting.
- Estimated cost is not reported because the local Workflow status does not expose AI Gateway billing data.
- Missing provider credentials appear as \`missing-credential\`.
- Raw provider responses are not included.
`
}

function processExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

function processGroupAlive(groupId: number): boolean {
  try {
    process.kill(-groupId, 0)
    return true
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM'
  }
}

async function waitForProcessGroupExit(
  groupId: number,
  timeoutMilliseconds: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMilliseconds
  while (processGroupAlive(groupId) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return !processGroupAlive(groupId)
}

function signalProcessGroup(groupId: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-groupId, signal)
    return true
  } catch {
    return false
  }
}

export async function stopProcessTree(
  child: ChildProcess,
  deadlineMilliseconds = PROCESS_STOP_DEADLINE_MS,
): Promise<void> {
  const groupId = child.pid
  if (!groupId) return
  if (!processGroupAlive(groupId)) {
    if (!processExited(child)) child.kill('SIGTERM')
    return
  }

  if (!signalProcessGroup(groupId, 'SIGTERM') && !processExited(child)) {
    child.kill('SIGTERM')
  }
  if (await waitForProcessGroupExit(groupId, deadlineMilliseconds)) return

  if (!signalProcessGroup(groupId, 'SIGKILL') && !processExited(child)) {
    child.kill('SIGKILL')
  }
  if (!await waitForProcessGroupExit(groupId, deadlineMilliseconds)) {
    throw new Error('Research Worker process group did not stop')
  }
}

export async function fetchWithDeadline(
  input: string | URL | Request,
  init: RequestInit,
  timeoutMilliseconds: number,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMilliseconds)
  try {
    const response = await fetcher(input, { ...init, signal: controller.signal })
    const body = await response.arrayBuffer()
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    })
  } finally {
    clearTimeout(timeout)
  }
}

async function waitForHealth(server: ChildProcess, output: string[]): Promise<void> {
  let lastError: unknown
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (processExited(server)) throw new Error(`Research Worker exited early:\n${output.join('')}`)
    try {
      const response = await fetchWithDeadline(`${ORIGIN}/__dev/health`, {}, 2_000)
      if (response.ok) return
    } catch (error) {
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`Research Worker did not become ready: ${String(lastError)}\n${output.join('')}`)
}

export function officeAnchorInputFromSample(sample: SampleCase): OfficeAnchorInput {
  const input: OfficeAnchorInput = {
    companyName: sample.companyName,
    knownAliases: sample.knownAliases,
    canonicalJobUrls: sample.canonicalJobUrls,
    observedNycLocationLabels: sample.observedNycLocationLabels,
    caseId: sample.caseId,
  }
  if (sample.knownDomain !== undefined) input.knownDomain = sample.knownDomain
  return input
}

async function startCase(sample: SampleCase): Promise<string> {
  const response = await fetchWithDeadline(`${ORIGIN}/__dev/address-research`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(officeAnchorInputFromSample(sample)),
  }, REQUEST_DEADLINE_MS)
  if (response.status !== 202) throw new Error(`Research start returned HTTP ${response.status}: ${await response.text()}`)
  const result = researchStartResponseSchema.safeParse(await response.json())
  if (!result.success) throw new Error('Research start did not return a run ID')
  return result.data.runId
}

function terminal(status: string): boolean {
  return status === 'complete' || status === 'errored' || status === 'terminated'
}

async function waitForWorkflow(runId: string): Promise<StatusResponse> {
  const deadline = Date.now() + WORKFLOW_DEADLINE_MS
  let delay = 250
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now()
    const response = await fetchWithDeadline(
      `${ORIGIN}/__dev/address-research/${encodeURIComponent(runId)}`,
      {},
      Math.min(REQUEST_DEADLINE_MS, Math.max(1, remaining)),
    )
    if (!response.ok) throw new Error(`Research status returned HTTP ${response.status}: ${await response.text()}`)
    const value = statusResponseSchema.parse(await response.json())
    if (terminal(value.status)) return value
    await new Promise((resolve) => setTimeout(resolve, delay))
    delay = Math.min(delay * 2, 5_000)
  }
  throw new Error(`Research Workflow ${runId} exceeded its bounded deadline`)
}

function distanceMeters(
  leftLatitude: number,
  leftLongitude: number,
  rightLatitude: number,
  rightLongitude: number,
): number {
  const radians = (value: number) => value * Math.PI / 180
  const earthRadius = 6_371_000
  const latitudeDelta = radians(rightLatitude - leftLatitude)
  const longitudeDelta = radians(rightLongitude - leftLongitude)
  const left = radians(leftLatitude)
  const right = radians(rightLatitude)
  const a = Math.sin(latitudeDelta / 2) ** 2 + (
    Math.cos(left) * Math.cos(right) * Math.sin(longitudeDelta / 2) ** 2
  )
  return 2 * earthRadius * Math.asin(Math.sqrt(a))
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

function harnessFailureCode(error: Error | null): string {
  if (error === null) return 'unknown-harness-error'
  if (error.message.includes('Research start returned HTTP')) return 'research-start-failed'
  if (error.message.includes('Research status returned HTTP')) return 'research-status-failed'
  if (error.message.includes('exceeded its bounded deadline')) return 'workflow-timeout'
  return 'harness-error'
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
    const address = proposal?.status === 'candidate' ? proposal.address : null
    const boroughAgreement = comparison.geoclient.status === 'matched' && sample.expectedBorough
      ? comparison.geoclient.borough === sample.expectedBorough
      : null
    const coordinateDistanceMeters = (
      comparison.geoclient.status === 'matched' &&
      sample.expectedLatitude !== undefined &&
      sample.expectedLongitude !== undefined
    )
      ? distanceMeters(
          sample.expectedLatitude,
          sample.expectedLongitude,
          comparison.geoclient.latitude,
          comparison.geoclient.longitude,
        )
      : null
    return {
      caseId: sample.caseId,
      expectedClass: sample.expectedClass,
      expectedAddress: sample.expectedAddress ?? null,
      workflowStatus: status.status,
      outcome: proposal?.status ?? null,
      reasonCode: proposal !== null && proposal.status !== 'candidate' ? proposal.reasonCode : null,
      address,
      addressMatches: address === null || sample.expectedAddress === undefined
        ? null
        : addressesAgree(address, sample.expectedAddress),
      evidenceCount: new Set(evidence.map(({ evidenceId }) => evidenceId)).size,
      sourceDomains: [...new Set(evidence.map(({ sourceDomain }) => sourceDomain))].sort(),
      diagnostics: status.diagnostics ?? [],
      searches: status.searches ?? [],
      google: comparison.google,
      geoclient: comparison.geoclient,
      boroughAgreement,
      coordinateDistanceMeters,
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
      expectedAddress: sample.expectedAddress ?? null,
      workflowStatus: 'harness-error',
      outcome: null,
      reasonCode: null,
      address: null,
      addressMatches: null,
      evidenceCount: 0,
      sourceDomains: [],
      diagnostics: [],
      searches: [],
      google: { status: 'skipped', reason: 'not-a-candidate' },
      geoclient: { status: 'skipped', reason: 'not-a-candidate' },
      boroughAgreement: null,
      coordinateDistanceMeters: null,
      modelSteps: null,
      searchCalls: null,
      fetchCalls: null,
      inputTokens: null,
      outputTokens: null,
      estimatedCostUsd: null,
      wallTimeMs: Date.now() - startedAt,
      failureCode: harnessFailureCode(error instanceof Error ? error : null),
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

  let stopPromise: Promise<void> | null = null
  const stopServer = () => {
    stopPromise ??= stopProcessTree(server)
    return stopPromise
  }
  const exitAfterSignal = (code: number) => {
    void stopServer().then(
      () => process.exit(code),
      () => process.exit(code),
    )
  }
  const onInterrupt = () => exitAfterSignal(130)
  const onTerminate = () => exitAfterSignal(143)
  process.once('SIGINT', onInterrupt)
  process.once('SIGTERM', onTerminate)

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
    process.off('SIGINT', onInterrupt)
    process.off('SIGTERM', onTerminate)
    await stopServer()
  }
}

if (import.meta.main) await runSample()
