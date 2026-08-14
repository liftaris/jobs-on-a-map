import { publishFinalizedRun, type FeedPublicationEnvironment } from './publish'

export type FinalizedPublicationEnvironment = FeedPublicationEnvironment

type FinalizedPublicationDependencies = {
  publish?: typeof publishFinalizedRun
}

export async function publishFinalizedRunOnly(
  environment: FinalizedPublicationEnvironment,
  runId: string,
  dependencies: FinalizedPublicationDependencies = {},
): Promise<void> {
  await (dependencies.publish ?? publishFinalizedRun)(environment, runId)
}
