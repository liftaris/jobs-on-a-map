import {
  officeAnchorInputSchema,
  type OfficeAnchorInput,
} from './contracts'
import {
  validateCompletedResearchResult,
  type EvidenceMetadata,
} from './dev-contract'

export type ResearchMetrics = {
  modelSteps: number
  searchCalls: number
  fetchCalls: number
  inputTokens: number
  outputTokens: number
}

export type ResearchEvidenceDiagnostic = {
  evidenceId: string
  title: string
  url: string
  sourceDomain: string
  fetchStatus: 'not-fetched' | 'fetched' | 'failed'
  failureCode: string | null
  byteCount: number | null
}

export type ResearchSearchDiagnostic = {
  sequence: number
  query: string
  status: 'ok' | 'failed'
  resultCount: number
}

type ResearchAgentPort = {
  startResearch(runId: string, input: OfficeAnchorInput): Promise<string>
  getEvidenceMetadata(evidenceIds: string[]): Promise<EvidenceMetadata[]> | EvidenceMetadata[]
  getResearchMetrics(): Promise<ResearchMetrics> | ResearchMetrics
  getResearchDiagnostics(): Promise<ResearchEvidenceDiagnostic[]> | ResearchEvidenceDiagnostic[]
  getResearchSearchDiagnostics(): Promise<ResearchSearchDiagnostic[]> | ResearchSearchDiagnostic[]
}

type WorkflowStatus = {
  status: string
  output?: unknown
}

export type ResearchDevDependencies<Environment> = {
  createRunId(): string
  getAgent(env: Environment, runId: string): Promise<ResearchAgentPort>
  getWorkflowStatus(env: Environment, runId: string): Promise<WorkflowStatus>
}

function jsonError(error: string, status: number): Response {
  return Response.json({ error }, { status })
}

async function startResearch<Environment>(
  request: Request,
  env: Environment,
  dependencies: ResearchDevDependencies<Environment>,
): Promise<Response> {
  let value: unknown
  try {
    value = await request.json()
  } catch {
    return jsonError('Expected a JSON request body', 400)
  }
  const parsed = officeAnchorInputSchema.safeParse(value)
  if (!parsed.success) return jsonError('Invalid office research input', 400)

  const runId = dependencies.createRunId()
  try {
    const agent = await dependencies.getAgent(env, runId)
    const workflowId = await agent.startResearch(runId, parsed.data)
    if (workflowId !== runId) return jsonError('Workflow identity mismatch', 500)
    return Response.json({ runId }, { status: 202 })
  } catch {
    return jsonError('Research Workflow could not start', 502)
  }
}

async function researchStatus<Environment>(
  runId: string,
  env: Environment,
  dependencies: ResearchDevDependencies<Environment>,
): Promise<Response> {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(runId)) {
    return jsonError('Invalid research run ID', 400)
  }

  let status: WorkflowStatus
  try {
    status = await dependencies.getWorkflowStatus(env, runId)
  } catch {
    return jsonError('Research status is temporarily unavailable', 502)
  }
  if (status.status === 'unknown') return jsonError('Research Workflow was not found', 404)

  if (status.status === 'complete') {
    let agent: ResearchAgentPort
    try {
      agent = await dependencies.getAgent(env, runId)
    } catch {
      return jsonError('Research status is temporarily unavailable', 502)
    }
    const candidate = typeof status.output === 'object' && status.output !== null
      ? status.output as { status?: unknown; evidenceIds?: unknown }
      : null
    const requestedEvidenceIds = candidate?.status === 'candidate' && Array.isArray(candidate.evidenceIds)
      ? candidate.evidenceIds.filter((value): value is string => typeof value === 'string')
      : []

    let evidence: EvidenceMetadata[]
    try {
      evidence = await agent.getEvidenceMetadata(requestedEvidenceIds)
    } catch {
      return jsonError('Research status is temporarily unavailable', 502)
    }

    let completed: ReturnType<typeof validateCompletedResearchResult>
    try {
      completed = validateCompletedResearchResult(status.output, evidence)
    } catch {
      return jsonError('Workflow returned an invalid result', 502)
    }

    let metrics: ResearchMetrics
    let diagnostics: ResearchEvidenceDiagnostic[]
    let searches: ResearchSearchDiagnostic[]
    try {
      metrics = await agent.getResearchMetrics()
      diagnostics = await agent.getResearchDiagnostics()
      searches = await agent.getResearchSearchDiagnostics()
    } catch {
      return jsonError('Research status is temporarily unavailable', 502)
    }
    return Response.json({
      runId,
      status: status.status,
      output: completed.output,
      evidence: completed.evidence,
      metrics,
      diagnostics,
      searches,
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
}

export async function handleResearchDevRequest<Environment>(
  request: Request,
  env: Environment,
  dependencies: ResearchDevDependencies<Environment>,
): Promise<Response> {
  const url = new URL(request.url)
  if (request.method === 'GET' && url.pathname === '/__dev/health') {
    return Response.json({ status: 'ready' })
  }
  if (request.method === 'POST' && url.pathname === '/__dev/address-research') {
    return startResearch(request, env, dependencies)
  }
  const statusMatch = url.pathname.match(/^\/__dev\/address-research\/([^/]+)$/)
  if (request.method === 'GET' && statusMatch?.[1]) {
    return researchStatus(statusMatch[1], env, dependencies)
  }
  return jsonError('Not found', 404)
}
