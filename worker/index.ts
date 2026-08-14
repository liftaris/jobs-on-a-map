import { publishFinalizedRunOnly } from './feed/finalize'
import { startRefreshForPublicationDebt } from './feed/publication-debt'
import {
  handleFeedRequest,
  handleHealthRequest,
  handleRefreshRequest,
} from './feed/routes'
import { consumeRefreshBatch } from './refresh/consumer'
import {
  reconcileOfficeAnchorResearchRuns,
  type OfficeAnchorResearchEnvironment,
} from './research/run'
import { handleOfficeAnchorResearchRequest } from './research/routes'
import { startRefreshRun } from './refresh/run'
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

    if (pathname.startsWith('/api/local/office-anchor-research/')) {
      return handleOfficeAnchorResearchRequest(
        request,
        env as Env & OfficeAnchorResearchEnvironment & { OFFICE_ANCHOR_RESEARCH_TOKEN?: string },
      )
    }

    if (pathname.startsWith('/api/')) {
      return Response.json({ error: 'Not found' }, { status: 404 })
    }

    return env.ASSETS.fetch(request)
  },

  async queue(batch, env) {
    await consumeRefreshBatch(batch, env, {
      publishFinalizedRun: async (runId) => {
        await publishFinalizedRunOnly(env, runId)
        await startRefreshForPublicationDebt(env, 'request')
      },
      resumeTerminalRun: async () => {
        await startRefreshForPublicationDebt(env, 'request')
      },
    })
  },

  scheduled(_controller, env, context) {
    context.waitUntil(startRefreshRun(env, 'scheduled').then(() => undefined))
    context.waitUntil(startRefreshForPublicationDebt(env, 'scheduled').then(() => undefined))
    context.waitUntil(
      reconcileOfficeAnchorResearchRuns(env as Env & OfficeAnchorResearchEnvironment).then(() => undefined),
    )
  },
} satisfies ExportedHandler<Env, RefreshQueueMessage>
