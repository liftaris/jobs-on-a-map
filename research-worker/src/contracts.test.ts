import { describe, expect, it } from 'vitest'
import {
  officeAnchorInputSchema,
  officeAnchorModelOutputSchema,
  officeAnchorProposalSchema,
  researchServiceStatusSchema,
  researchStartResultSchema,
} from './contracts'

const validInput = {
  companyName: 'Example Systems',
  knownDomain: 'example.com',
  knownAliases: ['Example'],
  canonicalJobUrls: ['https://jobs.example.com/roles/123'],
  observedNycLocationLabels: ['New York, NY'],
  caseId: 'example-systems-001',
}

describe('officeAnchorInputSchema', () => {
  it('accepts a bounded company input without a known domain', () => {
    const { knownDomain: _knownDomain, ...withoutDomain } = validInput
    expect(officeAnchorInputSchema.parse(withoutDomain)).toEqual(withoutDomain)
  })

  it.each([
    [{ ...validInput, extra: true }],
    [{ ...validInput, companyName: '   ' }],
    [{ ...validInput, companyName: 'x'.repeat(256) }],
    [{ ...validInput, knownDomain: 'HTTPS://example.com' }],
    [{ ...validInput, canonicalJobUrls: ['http://jobs.example.com/1'] }],
    [{ ...validInput, knownAliases: Array.from({ length: 11 }, (_, index) => `Alias ${index}`) }],
    [{ ...validInput, canonicalJobUrls: Array.from({ length: 11 }, (_, index) => `https://example.com/${index}`) }],
    [{ ...validInput, observedNycLocationLabels: Array.from({ length: 11 }, (_, index) => `New York ${index}`) }],
  ])('rejects invalid or unbounded input %#', (value) => {
    expect(() => officeAnchorInputSchema.parse(value)).toThrow()
  })
})

describe('officeAnchorProposalSchema', () => {
  it.each([
    {
      status: 'candidate',
      address: '120 Broadway, New York, NY 10271',
      evidenceIds: ['ev_001'],
      claimedConfidence: 'likely',
    },
    { status: 'no-result', reasonCode: 'no-supported-source' },
    { status: 'ambiguous', reasonCode: 'conflicting-addresses' },
    { status: 'blocked', reasonCode: 'source-blocked' },
    { status: 'budget-exhausted', reasonCode: 'budget-exhausted' },
  ])('accepts terminal result %#', (value) => {
    expect(officeAnchorProposalSchema.parse(value)).toEqual(value)
  })

  it.each([
    {
      status: 'candidate',
      address: '120 Broadway, New York, NY 10271',
      evidenceIds: [],
      claimedConfidence: 'likely',
    },
    {
      status: 'candidate',
      address: '120 Broadway, New York, NY 10271',
      evidenceIds: ['one', 'two', 'three', 'four'],
      claimedConfidence: 'verified',
    },
    {
      status: 'candidate',
      address: '120 Broadway, New York, NY 10271',
      evidenceIds: ['one', 'one'],
      claimedConfidence: 'corroborated',
    },
    {
      status: 'candidate',
      address: '120 Broadway, New York, NY 10271',
      evidenceIds: ['one'],
      claimedConfidence: 'verified',
      latitude: 40.708,
    },
    { status: 'no-result', reasonCode: 'anything-the-model-wants' },
    { status: 'blocked', reasonCode: 'source-blocked', rawPage: '<html>' },
    { status: 'candidate', address: '', evidenceIds: ['one'], claimedConfidence: 'likely' },
  ])('rejects unsafe or invalid result %#', (value) => {
    expect(() => officeAnchorProposalSchema.parse(value)).toThrow()
  })
})

describe('officeAnchorModelOutputSchema', () => {
  it('accepts one flat tool-call shape and strips explanatory fields', () => {
    expect(officeAnchorModelOutputSchema.parse({
      status: 'no-result',
      reasonCode: 'provider-unavailable',
      explanation: 'not retained',
    })).toEqual({
      status: 'no-result',
      reasonCode: 'provider-unavailable',
    })
  })
})

describe('researchServiceStatusSchema', () => {
  it('permits only canonical evidence references in service candidates', () => {
    const value = {
      runId: 'run-1',
      state: 'candidate',
      proposal: {
        status: 'candidate',
        address: '120 Broadway, New York, NY 10271',
        evidenceIds: ['ev_one'],
        claimedConfidence: 'likely',
      },
      evidence: [{
        evidenceId: 'ev_one',
        sourceDomain: 'example.com',
        url: 'https://example.com/office',
      }],
    }

    expect(researchServiceStatusSchema.parse(value)).toEqual(value)
    expect(() => researchServiceStatusSchema.parse({
      ...value,
      evidence: [{ evidenceId: 'ev_one', sourceDomain: 'example.com', url: 'http://example.com/office' }],
    })).toThrow()
  })
})

describe('researchStartResultSchema', () => {
  it('returns started or existing through the strict service contract', () => {
    expect(researchStartResultSchema.parse({
      runId: 'run-1',
      workflowId: 'run-1',
      state: 'existing',
    })).toEqual({
      runId: 'run-1',
      workflowId: 'run-1',
      state: 'existing',
    })
  })
})
