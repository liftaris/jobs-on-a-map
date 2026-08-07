import { approvedEmployerRegistry } from '../src/data/approved-employer-registry'
import { publishFinalizedRun } from './feed/publish'
import {
  handleFeedRequest,
  handleHealthRequest,
  handleRefreshRequest,
} from './feed/routes'
import { consumeRefreshBatch } from './refresh/consumer'
import type { RefreshQueueMessage } from './refresh/message'
import { startRefreshRun } from './refresh/run'

function logScheduledResult(result: Awaited<ReturnType<typeof startRefreshRun>>): void {
  console.info(
    JSON.stringify({
      event: 'refresh-run-scheduled',
      status: result.status,
      queuedCount: result.queuedCount,
      ...('runId' in result ? { runId: result.runId } : {}),
    }),
  )
}

export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url)

    if (pathname === '/api/jobs/feed') {
      return handleFeedRequest(request, env, { registry: approvedEmployerRegistry })
    }

    if (pathname === '/api/jobs/refresh') {
      return handleRefreshRequest(request, env, { registry: approvedEmployerRegistry })
    }

    if (pathname === '/api/health') {
      return handleHealthRequest(request)
    }

    if (pathname.startsWith('/api/')) {
      return Response.json({ error: 'Not found' }, { status: 404 })
    }

    return env.ASSETS.fetch(request)
  },

  async queue(batch, env) {
    await consumeRefreshBatch(batch, env, {
      registry: approvedEmployerRegistry,
      publishFinalizedRun: (runId) => publishFinalizedRun(env, runId).then(() => undefined),
    })
  },

  scheduled(_controller, env, context) {
    context.waitUntil(
      startRefreshRun(env, 'scheduled', approvedEmployerRegistry).then(logScheduledResult),
    )
  },
} satisfies ExportedHandler<Env, RefreshQueueMessage>
