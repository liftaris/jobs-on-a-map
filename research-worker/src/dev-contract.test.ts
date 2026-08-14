import { describe, expect, it } from 'vitest'
import { validateCompletedResearchResult } from './dev-contract'

const candidate = {
  status: 'candidate',
  address: '120 Broadway, New York, NY 10271',
  evidenceIds: ['ev_one'],
  claimedConfidence: 'likely',
} as const

describe('validateCompletedResearchResult', () => {
  it('accepts a candidate only when every evidence ID is in the run ledger', () => {
    expect(validateCompletedResearchResult(candidate, [{
      evidenceId: 'ev_one',
      sourceDomain: 'example.com',
      url: 'https://example.com/office',
    }])).toEqual({
      output: candidate,
      evidence: [{
        evidenceId: 'ev_one',
        sourceDomain: 'example.com',
        url: 'https://example.com/office',
      }],
    })
  })

  it.each([
    { evidence: [] },
    { evidence: [{ evidenceId: 'ev_other', sourceDomain: 'example.com', url: 'https://example.com/office' }] },
  ])('rejects a candidate with unknown evidence IDs %#', ({ evidence }) => {
    expect(() => validateCompletedResearchResult(candidate, evidence)).toThrow('unknown-evidence-id')
  })

  it('accepts a terminal no-result without evidence', () => {
    expect(validateCompletedResearchResult({
      status: 'no-result',
      reasonCode: 'no-supported-source',
    }, [])).toMatchObject({
      output: { status: 'no-result' },
      evidence: [],
    })
  })

  it('requires distinct source domains for corroborated confidence', () => {
    const corroborated = {
      ...candidate,
      evidenceIds: ['ev_one', 'ev_two'],
      claimedConfidence: 'corroborated' as const,
    }
    expect(() => validateCompletedResearchResult(corroborated, [
      { evidenceId: 'ev_one', sourceDomain: 'example.com', url: 'https://example.com/one' },
      { evidenceId: 'ev_two', sourceDomain: 'example.com', url: 'https://example.com/two' },
    ])).toThrow('insufficient-source-diversity')

    expect(validateCompletedResearchResult(corroborated, [
      { evidenceId: 'ev_one', sourceDomain: 'example.com', url: 'https://example.com/one' },
      { evidenceId: 'ev_two', sourceDomain: 'example.org', url: 'https://example.org/two' },
    ]).output).toEqual(corroborated)
  })

  it('rejects malformed Workflow output', () => {
    expect(() => validateCompletedResearchResult({ status: 'candidate' }, [])).toThrow('invalid-workflow-result')
  })
})
