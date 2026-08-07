export type RefreshQueueMessage = {
  runId: string
  companyId: string
}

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

  queue(batch) {
    console.info({
      event: 'worker.queue.placeholder',
      queue: batch.queue,
      messageCount: batch.messages.length,
    })
  },

  scheduled(controller) {
    console.info({
      event: 'worker.scheduled.placeholder',
      cron: controller.cron,
      scheduledTime: controller.scheduledTime,
    })
  },
} satisfies ExportedHandler<Env, RefreshQueueMessage>