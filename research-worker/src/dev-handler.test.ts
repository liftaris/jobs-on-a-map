import { describe, expect, it, vi } from 'vitest'
import { handleResearchDevRequest, type ResearchDevDependencies } from './dev-handler'
import { officeAnchorInputFromSample } from '../../scripts/research/run-office-anchor-sample'

const controlCase = {
  companyName: 'Airtable',
  knownDomain: 'airtable.com',
  knownAliases: [],
  canonicalJobUrls: [],
  observedNycLocationLabels: ['New York, NY'],
  caseId: 'control-airtable',
  expectedClass: 'candidate' as const,
  expectedAddress: '114 Crosby Street, New York, NY 10012',
  expectedBorough: 'manhattan' as const,
  expectedLatitude: 40.7242833,
  expectedLongitude: -73.9967369,
}
const input = officeAnchorInputFromSample(controlCase)

function dependencies(
  status: { status: string; output?: unknown } = { status: 'running' },
): ResearchDevDependencies<object> {
  return {
    createRunId: () => 'run-1',
    getAgent: vi.fn(async () => ({
      startResearch: vi.fn(async () => 'run-1'),
      getEvidenceMetadata: vi.fn(async () => [{
        evidenceId: 'ev_one',
        sourceDomain: 'example.com',
        url: 'https://example.com/office',
      }]),
      getResearchMetrics: vi.fn(async () => ({
        modelSteps: 2,
        searchCalls: 1,
        fetchCalls: 1,
        inputTokens: 10,
        outputTokens: 5,
      })),
      getResearchDiagnostics: vi.fn(async () => [{
        evidenceId: 'ev_one',
        title: 'Example office',
        url: 'https://example.com/office',
        sourceDomain: 'example.com',
        fetchStatus: 'fetched' as const,
        failureCode: null,
        byteCount: 512,
      }]),
      getResearchSearchDiagnostics: vi.fn(async () => [{
        sequence: 1,
        query: 'Example Systems New York office',
        status: 'ok' as const,
        resultCount: 1,
      }]),
    })),
    getWorkflowStatus: vi.fn(async () => status),
  }
}

describe('research development route', () => {
  it('starts and reads a completed strict control case through injected boundaries', async () => {
    const deps = dependencies({
      status: 'complete',
      output: {
        status: 'candidate',
        address: '114 Crosby Street, New York, NY 10012',
        evidenceIds: ['ev_one'],
        claimedConfidence: 'likely',
      },
    })
    const env = {}
    const start = await handleResearchDevRequest(new Request('https://research.test/__dev/address-research', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }), env, deps)
    expect(start.status).toBe(202)
    expect(await start.json()).toEqual({ runId: 'run-1' })

    const status = await handleResearchDevRequest(
      new Request('https://research.test/__dev/address-research/run-1'),
      env,
      deps,
    )
    expect(status.status).toBe(200)
    await expect(status.json()).resolves.toMatchObject({
      runId: 'run-1',
      status: 'complete',
      output: { status: 'candidate' },
      evidence: [{ evidenceId: 'ev_one', sourceDomain: 'example.com' }],
      metrics: { searchCalls: 1, fetchCalls: 1 },
      diagnostics: [{ evidenceId: 'ev_one', fetchStatus: 'fetched', byteCount: 512 }],
      searches: [{ sequence: 1, status: 'ok', resultCount: 1 }],
    })
  })

  it('rejects labelled sample-only fields at the Worker boundary', async () => {
    const response = await handleResearchDevRequest(new Request('https://research.test/__dev/address-research', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...input, expectedAddress: '114 Crosby Street' }),
    }), {}, dependencies())
    expect(response.status).toBe(400)
  })

  it('maps unknown Workflow status to 404 and binding failures to 502', async () => {
    const missing = await handleResearchDevRequest(
      new Request('https://research.test/__dev/address-research/run-1'),
      {},
      dependencies({ status: 'unknown' }),
    )
    expect(missing.status).toBe(404)

    const deps = dependencies()
    deps.getWorkflowStatus = async () => {
      throw new Error('binding failed')
    }
    const failed = await handleResearchDevRequest(
      new Request('https://research.test/__dev/address-research/run-1'),
      {},
      deps,
    )
    expect(failed.status).toBe(502)
    expect(await failed.json()).toEqual({ error: 'Research status is temporarily unavailable' })
  })

  it('maps Agent start and status RPC failures to bounded transient errors', async () => {
    const startDeps = dependencies()
    startDeps.getAgent = async () => {
      throw new Error('agent unavailable')
    }
    const start = await handleResearchDevRequest(new Request('https://research.test/__dev/address-research', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }), {}, startDeps)
    expect(start.status).toBe(502)
    expect(await start.json()).toEqual({ error: 'Research Workflow could not start' })

    const statusDeps = dependencies({
      status: 'complete',
      output: { status: 'no-result', reasonCode: 'no-supported-source' },
    })
    statusDeps.getAgent = async () => ({
      startResearch: async () => 'run-1',
      getEvidenceMetadata: async () => [],
      getResearchDiagnostics: async () => [],
      getResearchSearchDiagnostics: async () => [],
      getResearchMetrics: async () => {
        throw new Error('agent unavailable')
      },
    })
    const status = await handleResearchDevRequest(
      new Request('https://research.test/__dev/address-research/run-1'),
      {},
      statusDeps,
    )
    expect(status.status).toBe(502)
    expect(await status.json()).toEqual({ error: 'Research status is temporarily unavailable' })
  })
})
