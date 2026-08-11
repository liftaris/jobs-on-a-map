import {
  readPlacePublicationGeneration,
  type PlacePublicationGeneration,
} from '../places/repository'
import {
  startRefreshRun,
  type RefreshRunEnvironment,
  type StartRefreshRunResult,
} from '../refresh/run'
import {
  publishFinalizedRun,
  type FeedPublicationEnvironment,
} from './publish'

export type FinalizedPublicationEnvironment = FeedPublicationEnvironment & RefreshRunEnvironment

type PlaceRefreshSchedulingDependencies = {
  startRefresh?: typeof startRefreshRun
  readPlaceGeneration?: (db: D1Database) => Promise<PlacePublicationGeneration>
}

type FinalizedPublicationDependencies = PlaceRefreshSchedulingDependencies & {
  publish?: typeof publishFinalizedRun
}

export async function schedulePendingPlaceRefresh(
  environment: RefreshRunEnvironment,
  dependencies: PlaceRefreshSchedulingDependencies = {},
): Promise<StartRefreshRunResult | null> {
  const readGeneration = dependencies.readPlaceGeneration ?? readPlacePublicationGeneration
  const generation = await readGeneration(environment.DB)
  if (!generation.pending) return null
  return (dependencies.startRefresh ?? startRefreshRun)(environment, 'places-selection')
}

export async function publishFinalizedRunAndSchedulePlaceRefresh(
  environment: FinalizedPublicationEnvironment,
  runId: string,
  dependencies: FinalizedPublicationDependencies = {},
): Promise<void> {
  const publish = dependencies.publish ?? publishFinalizedRun
  await publish(environment, runId)
  await schedulePendingPlaceRefresh(environment, dependencies)
}
