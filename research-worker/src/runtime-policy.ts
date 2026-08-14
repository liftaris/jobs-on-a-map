export const allowedResearchToolNames = ['search_web', 'fetch_evidence'] as const

export function researchTurnConfig() {
  return {
    activeTools: [...allowedResearchToolNames],
    maxSteps: 6,
    sendReasoning: false,
    maxRetries: 0,
    providerOptions: {
      openai: { reasoningEffort: 'none' },
    },
  }
}

export function researchToolDecision(toolName: string) {
  return allowedResearchToolNames.includes(toolName as (typeof allowedResearchToolNames)[number])
    ? { action: 'allow' as const }
    : {
        action: 'block' as const,
        reason: 'Tool is not available for office research',
      }
}
