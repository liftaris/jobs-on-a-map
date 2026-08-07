import type { BoardSnapshot } from '../../src/data/job-boards/types'
import type { ApprovedEmployer } from '../../src/data/registry/types'
import { replaceEmployerRegistry } from '../db/registry-repository'
import { publishFinalizedRun } from '../feed/publish'
import { handleFeedRequest, handleHealthRequest } from '../feed/routes'
import { consumeRefreshBatch } from '../refresh/consumer'
import type { FetchBoard } from '../refresh/fetch-board'
import type { RefreshQueueMessage } from '../refresh/message'
import { startRefreshRun } from '../refresh/run'

const VERIFIED_AT = '2026-08-07'
const controlledRegistry: ApprovedEmployer[] = Array.from({ length: 22 }, (_, index) => {
  const number = index + 1
  const id = number === 1 ? 'alpha-labs' : number === 2 ? 'beta-systems' : `fixture-${number}`
  const name = number === 1 ? 'Alpha Labs' : number === 2 ? 'Beta Systems' : `Fixture Company ${number}`
  const boardToken = `${id}-board`
  const jobUrl = `https://boards.greenhouse.io/${boardToken}/jobs/software-engineer`
  const exact = number === 1
  return {
    sequence: number * 10,
    id,
    name,
    domain: `${id}.example`,
    anchor: exact
      ? {
          kind: 'exact',
          confidence: 'verified',
          label: 'Alpha fixture office',
          address: '10 Broadway, New York, NY 10004',
          borough: 'manhattan',
          latitude: 40.704,
          longitude: -74.012,
          evidence: [{ url: `https://${id}.example/contact`, kind: 'office', verifiedAt: VERIFIED_AT }],
          reviewedAt: VERIFIED_AT,
        }
      : {
          kind: 'borough-centroid',
          confidence: 'borough',
          label: 'Manhattan',
          address: null,
          borough: 'manhattan',
          latitude: 40.7831 + index / 100_000,
          longitude: -73.9712 - index / 100_000,
          evidence: [{ url: jobUrl, kind: 'posting-location', verifiedAt: VERIFIED_AT }],
          reviewedAt: VERIFIED_AT,
        },
    board: {
      provider: 'greenhouse',
      boardToken,
      sourceUrl: `https://${id}.example/careers`,
      verifiedAt: VERIFIED_AT,
    },
    representativeRole: {
      providerJobId: 'software-engineer',
      title: `Software Engineer, ${name}`,
      location: 'New York, NY',
      url: jobUrl,
      roleFamily: 'engineering',
      ruleId: 'include.engineering',
      ruleVersion: '2026-08-07.1',
    },
  }
})

async function ensureControlledRegistry(db: D1Database): Promise<void> {
  await replaceEmployerRegistry(db, controlledRegistry, 'integration-22', VERIFIED_AT)
}

const fetchControlledBoard: FetchBoard = async (config, company, signal) => {
  if (company.id === 'fixture-22') await scheduler.wait(1_500, { signal })
  if (config.provider !== 'greenhouse') throw new Error('Controlled test expects Greenhouse')
  const fetchedAt = new Date().toISOString()
  return {
    cacheKey: `greenhouse:${config.boardToken}`,
    companyId: company.id,
    provider: 'greenhouse',
    fetchedAt,
    jobs: [
      {
        id: `greenhouse:${config.boardToken}:software-engineer`,
        companyId: company.id,
        title: `Software Engineer, ${company.name}`,
        locationLabel: 'New York, NY',
        workplaceType: 'hybrid',
        source: 'greenhouse',
        sourceUrl: `https://boards.greenhouse.io/${config.boardToken}/jobs/software-engineer`,
        capturedAt: fetchedAt.slice(0, 10),
        borough: 'manhattan',
        locationRuleId: 'alias.manhattan',
        locationRuleVersion: '2026-08-07.1',
      },
    ],
  } satisfies BoardSnapshot
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/jobs/feed') {
      await ensureControlledRegistry(env.DB)
      return handleFeedRequest(request, env, {})
    }
    if (pathname === '/api/health') return handleHealthRequest(request)
    if (pathname.startsWith('/api/')) {
      return Response.json({ error: 'Not found' }, { status: 404 })
    }
    return env.ASSETS.fetch(request)
  },
  async queue(batch, env) {
    await ensureControlledRegistry(env.DB)
    await consumeRefreshBatch(batch, env, {
      fetchBoard: fetchControlledBoard,
      publishFinalizedRun: (runId) => publishFinalizedRun(env, runId).then(() => undefined),
    })
  },
  scheduled(_controller, env, context) {
    context.waitUntil(
      ensureControlledRegistry(env.DB)
        .then(() => startRefreshRun(env, 'scheduled'))
        .then(() => undefined),
    )
  },
} satisfies ExportedHandler<Env, RefreshQueueMessage>
