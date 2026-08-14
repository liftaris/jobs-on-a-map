import { describe, expect, it } from 'vitest'
import {
  aggregateSampleResults,
  officeAnchorInputFromSample,
  renderSampleReport,
  type SampleResult,
} from './run-office-anchor-sample'
import { officeAnchorInputSchema } from '../../research-worker/src/contracts'

const results: SampleResult[] = [
  {
    caseId: 'beta',
    expectedClass: 'no-candidate',
    expectedAddress: null,
    workflowStatus: 'complete',
    outcome: 'no-result',
    reasonCode: 'no-supported-source',
    address: null,
    addressMatches: null,
    evidenceCount: 0,
    sourceDomains: [],
    diagnostics: [],
    searches: [],
    google: { status: 'skipped', reason: 'missing-credential' },
    geoclient: { status: 'skipped', reason: 'missing-credential' },
    boroughAgreement: null,
    coordinateDistanceMeters: null,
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
    expectedAddress: '120 Broadway, New York, NY 10271',
    workflowStatus: 'complete',
    outcome: 'candidate',
    reasonCode: null,
    address: '120 Broadway, New York, NY 10271',
    addressMatches: true,
    evidenceCount: 1,
    sourceDomains: ['example.com'],
    diagnostics: [{
      evidenceId: 'ev_one',
      title: 'Example Systems office',
      url: 'https://example.com/office',
      sourceDomain: 'example.com',
      fetchStatus: 'fetched',
      failureCode: null,
      byteCount: 512,
    }],
    searches: [{
      sequence: 1,
      query: 'Example Systems New York office',
      status: 'ok',
      resultCount: 1,
    }],
    google: { status: 'selected', placeId: 'ChIJ-example', matchClass: 'address-and-name' },
    geoclient: {
      status: 'matched',
      normalizedAddress: '120 BROADWAY, MANHATTAN, NY 10271',
      borough: 'manhattan',
      latitude: 40.708,
      longitude: -74.011,
    },
    boroughAgreement: true,
    coordinateDistanceMeters: 15,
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
  it('builds strict Worker input from a labelled control case', () => {
    const input = officeAnchorInputFromSample({
      caseId: 'control-airtable',
      companyName: 'Airtable',
      knownDomain: 'airtable.com',
      knownAliases: [],
      canonicalJobUrls: [],
      observedNycLocationLabels: ['New York, NY'],
      expectedClass: 'candidate',
      expectedAddress: '114 Crosby Street, New York, NY 10012',
      expectedBorough: 'manhattan',
      expectedLatitude: 40.7242833,
      expectedLongitude: -73.9967369,
    })

    expect(officeAnchorInputSchema.parse(input)).toEqual({
      caseId: 'control-airtable',
      companyName: 'Airtable',
      knownDomain: 'airtable.com',
      knownAliases: [],
      canonicalJobUrls: [],
      observedNycLocationLabels: ['New York, NY'],
    })
  })

  it('produces stable aggregates for randomized input order', () => {
    expect(aggregateSampleResults(results)).toEqual(aggregateSampleResults([...results].reverse()))
    expect(renderSampleReport(results)).toEqual(renderSampleReport([...results].reverse()))
  })

  it('reports explicit skipped comparisons and no raw provider data', () => {
    const report = renderSampleReport(results)
    expect(report).toContain('missing-credential')
    expect(report).toContain('ChIJ-example')
    expect(report).toContain('Expected address')
    expect(report).toContain('Evidence')
    expect(report).toContain('Model steps')
    expect(report).toContain('Estimated cost USD')
    expect(report).toContain('Evidence diagnostics')
    expect(report).toContain('Search diagnostics')
    expect(report).toContain('Example Systems New York office')
    expect(report).toContain('https://example.com/office')
    expect(report).not.toMatch(/raw_response|formattedAddress|response body|<html>/i)
    expect(report).not.toMatch(/ +$/m)
  })

  it('counts each terminal outcome once', () => {
    expect(aggregateSampleResults(results)).toMatchObject({
      total: 2,
      outcomes: { candidate: 1, 'no-result': 1 },
      completed: 2,
      quality: {
        addressMatches: 1,
        addressMismatches: 0,
        unexpectedCandidates: 0,
        falseCandidateRate: 0,
        boroughAgreements: 1,
        boroughDisagreements: 0,
        geoclientWithin100Meters: 1,
      },
    })
  })
})
