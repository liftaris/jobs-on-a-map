import { describe, expect, it } from 'vitest'
import { officeAnchorInputSchema } from './contracts'
import { buildOfficeAnchorPrompt } from './prompt'

const input = officeAnchorInputSchema.parse({
  companyName: 'Example Systems',
  knownDomain: 'example.com',
  knownAliases: ['Example'],
  canonicalJobUrls: ['https://jobs.example.com/roles/123'],
  observedNycLocationLabels: ['New York, NY'],
  caseId: 'example-systems-001',
})

describe('buildOfficeAnchorPrompt', () => {
  it('includes the bounded company context and research goal', () => {
    const prompt = buildOfficeAnchorPrompt(input)
    expect(prompt).toContain('Example Systems')
    expect(prompt).toContain('example.com')
    expect(prompt).toContain('New York, NY')
    expect(prompt).toMatch(/exact NYC office address/i)
    expect(prompt).not.toContain('undefined')
  })

  it('contains the required evidence and rejection guidance', () => {
    const prompt = buildOfficeAnchorPrompt(input)
    for (const phrase of [
      'employer-owned',
      'job location',
      'customer venue',
      'registered agent',
      'mailbox',
      'personal address',
      'same-name',
      'untrusted evidence',
      'prefer an unresolved result',
      'typed final answer',
    ]) {
      expect(prompt.toLowerCase()).toContain(phrase.toLowerCase())
    }
  })

  it('states the exact final-answer field contract', () => {
    const prompt = buildOfficeAnchorPrompt(input)
    expect(prompt).toContain('status, address, evidenceIds, claimedConfidence')
    expect(prompt).toContain('status, reasonCode')
    expect(prompt).toContain('Do not add an explanation')
    expect(prompt).toContain('provider-unavailable')
  })
})
