import {
  publishFinalizedRunAndSchedulePlaceRefresh,
  schedulePendingPlaceRefresh,
} from './feed/finalize'
import {
  handleFeedRequest,
  handleHealthRequest,
  handleRefreshRequest,
} from './feed/routes'
import { scheduleRefreshAndPlaces } from './places/run'
import { consumeRefreshBatch } from './refresh/consumer'
import type { RefreshQueueMessage } from './refresh/message'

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
      publishFinalizedRun: (runId) => publishFinalizedRunAndSchedulePlaceRefresh(env, runId),
      resumeTerminalRun: () => schedulePendingPlaceRefresh(env).then(() => undefined),
    })
  },

  scheduled(_controller, env, context) {
    scheduleRefreshAndPlaces(env, context)
  },
} satisfies ExportedHandler<Env, RefreshQueueMessage>
