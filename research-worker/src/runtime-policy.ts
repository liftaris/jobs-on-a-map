export const allowedResearchToolNames = ['search_web', 'fetch_evidence'] as const
const allowedResearchTools = new Set<string>(allowedResearchToolNames)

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
  return allowedResearchTools.has(toolName)
    ? { action: 'allow' as const }
    : {
        action: 'block' as const,
        reason: 'Tool is not available for office research',
      }
}
