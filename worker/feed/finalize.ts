import { startRefreshRun, type RefreshRunEnvironment } from '../refresh/run'
import {
  publishFinalizedRun,
  type FeedPublicationEnvironment,
} from './publish'

export type FinalizedPublicationEnvironment = FeedPublicationEnvironment & RefreshRunEnvironment

type FinalizedPublicationDependencies = {
  publish?: typeof publishFinalizedRun
  startRefresh?: typeof startRefreshRun
}

export async function publishFinalizedRunAndSchedulePlaceRefresh(
  environment: FinalizedPublicationEnvironment,
  runId: string,
  dependencies: FinalizedPublicationDependencies = {},
): Promise<void> {
  const publish = dependencies.publish ?? publishFinalizedRun
  const startRefresh = dependencies.startRefresh ?? startRefreshRun
  const published = await publish(environment, runId)

  if (published.placeStateChangedDuringPublication) {
    await startRefresh(environment, 'places-selection')
  }
}
