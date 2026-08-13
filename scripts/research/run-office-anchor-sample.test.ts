import { describe, expect, it } from 'vitest'
import {
  aggregateSampleResults,
  renderSampleReport,
  type SampleResult,
} from './run-office-anchor-sample'

const results: SampleResult[] = [
  {
    caseId: 'beta',
    expectedClass: 'no-candidate',
    workflowStatus: 'complete',
    outcome: 'no-result',
    address: null,
    evidenceCount: 0,
    sourceDomains: [],
    google: { status: 'skipped', reason: 'missing-credential' },
    geoclient: { status: 'skipped', reason: 'missing-credential' },
    modelSteps: null,
    searchCalls: null,
    fetchCalls: null,
    inputTokens: null,
    outputTokens: null,
    estimatedCostUsd: null,
    wallTimeMs: 200,
    failureCode: null,
  },
  {
    caseId: 'alpha',
    expectedClass: 'candidate',
    workflowStatus: 'complete',
    outcome: 'candidate',
    address: '120 Broadway, New York, NY 10271',
    evidenceCount: 1,
    sourceDomains: ['example.com'],
    google: { status: 'selected', placeId: 'ChIJ-example', matchClass: 'address-and-name' },
    geoclient: { status: 'matched', borough: 'manhattan' },
    modelSteps: 3,
    searchCalls: 1,
    fetchCalls: 1,
    inputTokens: 100,
    outputTokens: 20,
    estimatedCostUsd: null,
    wallTimeMs: 100,
    failureCode: null,
  },
]

describe('office anchor sample reporting', () => {
  it('produces stable aggregates for randomized input order', () => {
    expect(aggregateSampleResults(results)).toEqual(aggregateSampleResults([...results].reverse()))
    expect(renderSampleReport(results)).toEqual(renderSampleReport([...results].reverse()))
  })

  it('reports explicit skipped comparisons and no raw provider data', () => {
    const report = renderSampleReport(results)
    expect(report).toContain('missing-credential')
    expect(report).toContain('ChIJ-example')
    expect(report).not.toMatch(/raw_response|formattedAddress|response body|<html>/i)
  })

  it('counts each terminal outcome once', () => {
    expect(aggregateSampleResults(results)).toMatchObject({
      total: 2,
      outcomes: { candidate: 1, 'no-result': 1 },
      completed: 2,
    })
  })
})
