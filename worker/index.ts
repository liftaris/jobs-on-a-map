import { approvedEmployerRegistry } from '../src/data/approved-employer-registry'
import { consumeRefreshBatch } from './refresh/consumer'
import type { RefreshQueueMessage } from './refresh/message'
import { startRefreshRun } from './refresh/run'

type ApiMethod = 'GET' | 'POST'

function apiPlaceholder(request: Request, allowedMethod: ApiMethod): Response {
  if (request.method !== allowedMethod) {
    return Response.json(
      { error: 'Method not allowed' },
      { status: 405, headers: { Allow: allowedMethod } },
    )
  }

  return Response.json({ error: 'API not implemented' }, { status: 501 })
}

export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url)

    if (pathname === '/api/jobs/feed') {
      return apiPlaceholder(request, 'GET')
    }

    if (pathname === '/api/jobs/refresh') {
      return apiPlaceholder(request, 'POST')
    }

    if (pathname.startsWith('/api/')) {
      return Response.json({ error: 'Not found' }, { status: 404 })
    }

    return env.ASSETS.fetch(request)
  },

  async queue(batch, env) {
    await consumeRefreshBatch(batch, env, { registry: approvedEmployerRegistry })
  },

  async scheduled(_controller, env) {
    const result = await startRefreshRun(env, 'scheduled', approvedEmployerRegistry)
    console.info(
      JSON.stringify({
        event: 'refresh-run-scheduled',
        status: result.status,
        queuedCount: result.queuedCount,
        ...('runId' in result ? { runId: result.runId } : {}),
      }),
    )
  },
} satisfies ExportedHandler<Env, RefreshQueueMessage>
