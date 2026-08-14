import { readPublicationGenerations } from '../db/repository'
import { startRefreshRun, type RefreshRunEnvironment, type StartRefreshSource } from '../refresh/run'

export type PublicationDebtResult =
  | { status: 'caught-up'; contentGeneration: number; publishedGeneration: number }
  | {
      status: 'refresh-started' | 'refresh-reused' | 'no-source'
      contentGeneration: number
      publishedGeneration: number
      runId?: string
    }

type PublicationDebtDependencies = {
  readGenerations?: typeof readPublicationGenerations
  startRefresh?: typeof startRefreshRun
}

export async function startRefreshForPublicationDebt(
  environment: RefreshRunEnvironment,
  source: StartRefreshSource = 'request',
  dependencies: PublicationDebtDependencies = {},
): Promise<PublicationDebtResult> {
  const readGenerations = dependencies.readGenerations ?? readPublicationGenerations
  const startRefresh = dependencies.startRefresh ?? startRefreshRun
  const generations = await readGenerations(environment.DB)
  if (generations.contentGeneration <= generations.publishedGeneration) {
    return { status: 'caught-up', ...generations }
  }

  const refresh = await startRefresh(environment, source)
  if (refresh.status === 'empty-source-snapshot') {
    return { status: 'no-source', ...generations }
  }
  return {
    status: refresh.status === 'queued' ? 'refresh-started' : 'refresh-reused',
    ...generations,
    runId: refresh.runId,
  }
}
