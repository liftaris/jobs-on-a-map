import { startOfficeAnchorResearchRun, reconcileOfficeAnchorResearchRun } from './run'
import type { OfficeAnchorResearchEnvironment } from './run'
import { readOfficeAnchorResearchRun } from './repository'
import { z } from 'zod'

export type ResearchRouteEnvironment = Omit<Env, 'OFFICE_ANCHOR_RESEARCH'> & OfficeAnchorResearchEnvironment & {
  DB: D1Database
  OFFICE_ANCHOR_RESEARCH_TOKEN?: string
}

const startBodySchema = z
  .object({
    companyId: z
      .string()
      .min(1)
      .max(128)
      .refine((value) => value === value.trim())
      .optional(),
  })
  .strict()

function notFound(): Response {
  return Response.json({ error: 'Not found' }, { status: 404 })
}

function methodNotAllowed(method: 'GET' | 'POST'): Response {
  return Response.json(
    { error: 'Method not allowed' },
    { status: 405, headers: { Allow: method } },
  )
}

function bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value)
}

async function sameText(left: string, right: string): Promise<boolean> {
  const leftBytes = bytes(left)
  const rightBytes = bytes(right)
  if (leftBytes.length !== rightBytes.length) return false
  const digest = await crypto.subtle.digest('SHA-256', leftBytes)
  const other = await crypto.subtle.digest('SHA-256', rightBytes)
  const a = new Uint8Array(digest)
  const b = new Uint8Array(other)
  let diff = 0
  for (let index = 0; index < a.length; index += 1) {
    const leftByte = a[index]
    const rightByte = b[index]
    if (leftByte === undefined || rightByte === undefined) return false
    diff |= leftByte ^ rightByte
  }
  return diff === 0
}

async function authorized(request: Request, env: ResearchRouteEnvironment): Promise<boolean> {
  const token = env.OFFICE_ANCHOR_RESEARCH_TOKEN
  if (token === undefined || token.length === 0) return false
  const authorization = request.headers.get('Authorization')
  if (authorization === null) return false
  const expected = `Bearer ${token}`
  return authorization === expected && await sameText(authorization, expected)
}

async function start(request: Request, env: ResearchRouteEnvironment): Promise<Response> {
  if (request.method !== 'POST') return methodNotAllowed('POST')
  if (!request.headers.get('content-type')?.includes('application/json')) {
    return Response.json({ error: 'Expected JSON request body' }, { status: 400 })
  }
  const body = startBodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) {
    if (body.error.issues.some((issue) => issue.path[0] === 'companyId')) {
      return Response.json({ error: 'Invalid company ID' }, { status: 400 })
    }
    return Response.json({ error: 'Invalid request body' }, { status: 400 })
  }
  const { companyId } = body.data
  const result = await startOfficeAnchorResearchRun(env, { companyId })
  return Response.json(result, {
    status: result.status === 'no-candidate' || result.status === 'stale-or-ineligible' ? 404 : 202,
    headers: { 'Cache-Control': 'no-store' },
  })
}

async function status(request: Request, env: ResearchRouteEnvironment): Promise<Response> {
  if (request.method !== 'GET') return methodNotAllowed('GET')
  const url = new URL(request.url)
  const runId = url.searchParams.get('runId')
  if (runId === null || runId.trim() !== runId || runId.length === 0 || runId.length > 100) {
    return Response.json({ error: 'Invalid run ID' }, { status: 400 })
  }
  await reconcileOfficeAnchorResearchRun(env, runId)
  const run = await readOfficeAnchorResearchRun(env.DB, runId)
  if (run === null) return notFound()
  const proposal = await env.DB
    .prepare(
      `SELECT address, claimed_confidence
       FROM office_anchor_research_proposals
       WHERE run_id = ?
       LIMIT 1`,
    )
    .bind(runId)
    .first<{ address: string; claimed_confidence: string }>()
  const evidence = await env.DB
    .prepare(
      `SELECT evidence.evidence_id, evidence.url, evidence.source_domain
       FROM office_anchor_research_proposals AS proposal
       JOIN office_anchor_research_proposal_evidence AS evidence
         ON evidence.proposal_run_id = proposal.run_id
       WHERE proposal.run_id = ?
       ORDER BY evidence.sequence`,
    )
    .bind(runId)
    .all<{ evidence_id: string; url: string; source_domain: string }>()
  return Response.json({
    run,
    proposal: proposal === null
      ? null
      : {
          address: proposal.address,
          claimedConfidence: proposal.claimed_confidence,
          evidence: evidence.results.map((reference) => ({
            evidenceId: reference.evidence_id,
            url: reference.url,
            sourceDomain: reference.source_domain,
          })),
        },
  }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function handleOfficeAnchorResearchRequest(
  request: Request,
  env: ResearchRouteEnvironment,
): Promise<Response> {
  if (!(await authorized(request, env))) return notFound()
  const { pathname } = new URL(request.url)
  if (pathname === '/api/local/office-anchor-research/start') return start(request, env)
  if (pathname === '/api/local/office-anchor-research/status') return status(request, env)
  return notFound()
}
