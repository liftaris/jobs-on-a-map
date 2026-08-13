import { describe, expect, it, vi } from 'vitest'
import type { OfficeAnchorProposal } from './contracts'
import { runOfficeAnchorPrompt } from './workflow-core'

const input = {
  companyName: 'Example Systems',
  knownDomain: 'example.com',
  knownAliases: [],
  canonicalJobUrls: [],
  observedNycLocationLabels: ['New York, NY'],
  caseId: 'example-systems-001',
}

const candidate: OfficeAnchorProposal = {
  status: 'candidate',
  address: '120 Broadway, New York, NY 10271',
  evidenceIds: ['ev_one'],
  claimedConfidence: 'likely',
}

describe('runOfficeAnchorPrompt', () => {
  it('passes the typed contract to one Think prompt step', async () => {
    const prompt = vi.fn(async () => ({ result: candidate }))
    await expect(runOfficeAnchorPrompt(input, { prompt })).resolves.toEqual(candidate)
    expect(prompt).toHaveBeenCalledWith('research-office-anchor', expect.objectContaining({
      prompt: expect.stringContaining('Example Systems'),
      timeout: '10 minutes',
    }))
  })

  it('propagates a missing-final-answer failure', async () => {
    const prompt = vi.fn(async () => {
      throw new Error('Model ended the turn without calling the think_final_answer tool')
    })
    await expect(runOfficeAnchorPrompt(input, { prompt })).rejects.toThrow('think_final_answer')
  })
})
