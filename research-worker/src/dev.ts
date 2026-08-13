import { getAgentByName } from 'agents'
import { officeAnchorInputSchema } from './contracts'
import { validateCompletedResearchResult } from './dev-contract'
import { OfficeAnchorResearchAgent } from './agent'
import { OfficeAnchorResearchWorkflow } from './workflow'

export { OfficeAnchorResearchAgent, OfficeAnchorResearchWorkflow }

function jsonError(error: string, status: number): Response {
  return Response.json({ error }, { status })
}

async function startResearch(request: Request, env: Env): Promise<Response> {
  let value: unknown
  try {
    value = await request.json()
  } catch {
    return jsonError('Expected a JSON request body', 400)
  }
  const parsed = officeAnchorInputSchema.safeParse(value)
  if (!parsed.success) return jsonError('Invalid office research input', 400)

  const runId = crypto.randomUUID()
  const agent = await getAgentByName(env.OfficeAnchorResearchAgent, runId)
  try {
    const workflowId = await agent.startResearch(runId, parsed.data)
    if (workflowId !== runId) return jsonError('Workflow identity mismatch', 500)
    return Response.json({ runId }, { status: 202 })
  } catch {
    return jsonError('Research Workflow could not start', 502)
  }
}

async function researchStatus(runId: string, env: Env): Promise<Response> {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(runId)) {
    return jsonError('Invalid research run ID', 400)
  }
  try {
    const instance = await env.OFFICE_ANCHOR_WORKFLOW.get(runId)
    const status = await instance.status()
    if (status.status === 'complete') {
      const agent = await getAgentByName(env.OfficeAnchorResearchAgent, runId)
      const candidate = typeof status.output === 'object' && status.output !== null
        ? status.output as { status?: unknown; evidenceIds?: unknown }
        : null
      const requestedEvidenceIds = candidate?.status === 'candidate' && Array.isArray(candidate.evidenceIds)
        ? candidate.evidenceIds.filter((value): value is string => typeof value === 'string')
        : []
      const evidence = await agent.getEvidenceMetadata(requestedEvidenceIds)
      let completed
      try {
        completed = validateCompletedResearchResult(status.output, evidence)
      } catch {
        return jsonError('Workflow returned an invalid result', 502)
      }
      const metrics = await agent.getResearchMetrics()
      return Response.json({
        runId,
        status: status.status,
        output: completed.output,
        evidence: completed.evidence,
        metrics,
      })
    }
    if (status.status === 'errored' || status.status === 'terminated') {
      return Response.json({
        runId,
        status: status.status,
        error: 'Research Workflow did not complete',
      })
    }
    return Response.json({ runId, status: status.status })
  } catch {
    return jsonError('Research Workflow was not found', 404)
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === 'GET' && url.pathname === '/__dev/health') {
      return Response.json({ status: 'ready' })
    }
    if (request.method === 'POST' && url.pathname === '/__dev/address-research') {
      return startResearch(request, env)
    }
    const statusMatch = url.pathname.match(/^\/__dev\/address-research\/([^/]+)$/)
    if (request.method === 'GET' && statusMatch?.[1]) {
      return researchStatus(statusMatch[1], env)
    }
    return jsonError('Not found', 404)
  },
} satisfies ExportedHandler<Env>
