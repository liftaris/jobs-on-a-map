import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import type { EvidenceFetchResult, EvidenceSource } from './evidence'
import type { SearchCandidate } from './search'

export const SEARCH_LIMIT = 2
export const FETCH_LIMIT = 4

export type ResearchBudgetKind = 'search' | 'fetch'

type ResearchToolDependencies = {
  reserveBudget: (kind: ResearchBudgetKind, limit: number) => boolean
  search: (query: string) => Promise<SearchCandidate[]>
  saveEvidenceSources: (sources: readonly EvidenceSource[]) => void
  fetch: (evidenceId: string) => Promise<EvidenceFetchResult>
}

export function createResearchToolHandlers(dependencies: ResearchToolDependencies) {
  return {
    async searchWeb(query: string) {
      if (!dependencies.reserveBudget('search', SEARCH_LIMIT)) {
        return { status: 'budget-exhausted' as const }
      }
      try {
        const candidates = await dependencies.search(query)
        dependencies.saveEvidenceSources(candidates)
        return {
          status: 'ok' as const,
          candidates: candidates.map(({ evidenceId, title, sourceDomain, extract }) => ({
            evidenceId,
            title,
            sourceDomain,
            extract,
          })),
        }
      } catch {
        return { status: 'provider-error' as const }
      }
    },

    async fetchEvidence(evidenceId: string) {
      if (!dependencies.reserveBudget('fetch', FETCH_LIMIT)) {
        return { status: 'budget-exhausted' as const }
      }
      return dependencies.fetch(evidenceId)
    },
  }
}

export function createResearchTools(dependencies: ResearchToolDependencies): ToolSet {
  const handlers = createResearchToolHandlers(dependencies)
  return {
    search_web: tool({
      description: 'Search the public web for evidence about the company office.',
      inputSchema: z.object({ query: z.string().trim().min(1).max(500) }).strict(),
      execute: async ({ query }) => handlers.searchWeb(query),
    }),
    fetch_evidence: tool({
      description: 'Read one search result by its evidence ID.',
      inputSchema: z.object({ evidenceId: z.string().min(1).max(128) }).strict(),
      execute: async ({ evidenceId }) => handlers.fetchEvidence(evidenceId),
    }),
  }
}
