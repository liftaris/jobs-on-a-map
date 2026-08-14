import { describe, expect, it } from 'vitest'
import {
  allowedResearchToolNames,
  researchTurnConfig,
  researchToolDecision,
} from './runtime-policy'

describe('research runtime policy', () => {
  it('limits every turn to the two research tools and six model steps', () => {
    expect(allowedResearchToolNames).toEqual(['search_web', 'fetch_evidence'])
    expect(researchTurnConfig()).toEqual({
      activeTools: ['search_web', 'fetch_evidence'],
      maxSteps: 6,
      sendReasoning: false,
      maxRetries: 0,
      providerOptions: {
        openai: { reasoningEffort: 'none' },
      },
    })
  })

  it('allows only the two research tools', () => {
    expect(researchToolDecision('search_web')).toEqual({ action: 'allow' })
    expect(researchToolDecision('fetch_evidence')).toEqual({ action: 'allow' })
    expect(researchToolDecision('write')).toEqual({
      action: 'block',
      reason: 'Tool is not available for office research',
    })
    expect(researchToolDecision('bash')).toEqual({
      action: 'block',
      reason: 'Tool is not available for office research',
    })
  })
})
