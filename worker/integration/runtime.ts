import type { BoardSnapshot } from '../../src/data/job-boards/types'
import type { ApprovedEmployer } from '../../src/data/registry/types'
import { publishFinalizedRun } from '../feed/publish'
import { handleFeedRequest, handleHealthRequest } from '../feed/routes'
import { consumeRefreshBatch } from '../refresh/consumer'
import type { FetchBoard } from '../refresh/fetch-board'
import type { RefreshQueueMessage } from '../refresh/message'
import { startRefreshRun } from '../refresh/run'

const VERIFIED_AT = '2026-08-07'
const controlledRegistry: ApprovedEmployer[] = [
  {
    sequence: 10,
    id: 'alpha-labs',
    name: 'Alpha Labs',
    domain: 'alpha.example',
    logo: {
      path: '/logos/alpha-labs.svg',
      sourceUrl: 'https://alpha.example/logo.svg',
      sha256: 'a'.repeat(64),
      mediaType: 'image/png',
      width: 32,
      height: 32,
      verifiedAt: VERIFIED_AT,
    },
    office: {
      label: 'Alpha fixture office',
      address: '10 Broadway, New York, NY 10004',
      borough: 'manhattan',
      latitude: 40.704,
      longitude: -74.012,
      evidence: [
        { url: 'https://alpha.example/contact', kind: 'office', verifiedAt: VERIFIED_AT },
      ],
    },
    board: {
      provider: 'greenhouse',
      boardToken: 'alpha-fixture',
      sourceUrl: 'https://alpha.example/careers',
      verifiedAt: VERIFIED_AT,
    },
  },
  {
    sequence: 20,
    id: 'beta-systems',
    name: 'Beta Systems',
    domain: 'beta.example',
    logo: {
      path: '/logos/beta-systems.svg',
      sourceUrl: 'https://beta.example/logo.svg',
      sha256: 'b'.repeat(64),
      mediaType: 'image/png',
      width: 32,
      height: 32,
      verifiedAt: VERIFIED_AT,
    },
    office: {
      label: 'Beta fixture office',
      address: '20 Broadway, New York, NY 10004',
      borough: 'manhattan',
      latitude: 40.705,
      longitude: -74.011,
      evidence: [
        { url: 'https://beta.example/contact', kind: 'office', verifiedAt: VERIFIED_AT },
      ],
    },
    board: {
      provider: 'greenhouse',
      boardToken: 'beta-fixture',
      sourceUrl: 'https://beta.example/careers',
      verifiedAt: VERIFIED_AT,
    },
  },
]

const fetchControlledBoard: FetchBoard = async (config, company, signal) => {
  if (company.id === 'beta-systems') await scheduler.wait(1_500, { signal })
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
        locationRuleVersion: '2026-08-06.1',
      },
    ],
  } satisfies BoardSnapshot
}

export default {
  fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (pathname === '/api/jobs/feed') {
      return handleFeedRequest(request, env, { registry: controlledRegistry })
    }
    if (pathname === '/api/health') return handleHealthRequest(request)
    if (pathname.startsWith('/api/')) {
      return Response.json({ error: 'Not found' }, { status: 404 })
    }
    return env.ASSETS.fetch(request)
  },
  async queue(batch, env) {
    await consumeRefreshBatch(batch, env, {
      registry: controlledRegistry,
      fetchBoard: fetchControlledBoard,
      publishFinalizedRun: (runId) => publishFinalizedRun(env, runId).then(() => undefined),
    })
  },
  scheduled(_controller, env, context) {
    context.waitUntil(startRefreshRun(env, 'scheduled', controlledRegistry).then(() => undefined))
  },
} satisfies ExportedHandler<Env, RefreshQueueMessage>
