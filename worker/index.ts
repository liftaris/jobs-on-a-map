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
      return handleFeedRequest(request, env, {})
    }

    if (pathname === '/api/jobs/refresh') {
      return handleRefreshRequest(request, env)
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
      publishFinalizedRun: (runId) => publishFinalizedRun(env, runId).then(() => undefined),
    })
  },

  scheduled(_controller, env, context) {
    context.waitUntil(
      startRefreshRun(env, 'scheduled').then(logScheduledResult),
    )
  },
} satisfies ExportedHandler<Env, RefreshQueueMessage>
