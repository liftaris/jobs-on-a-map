import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Company } from '../types'
import { fetchAshbyBoard, parseAshbyBoard } from './ashby'
import { parseGreenhouseBoard } from './greenhouse'
import { parseLeverBoard } from './lever'
import { LOCATION_RULE_VERSION } from './location'
import { assertBoardSnapshot } from './validation'

const company: Company = {
  id: 'fixture-company',
  name: 'Fixture Company',
  domain: 'fixture.test',
  logoPath: '/logos/fixture-company.png',
  location: {
    state: 'anchored',
    office: {
      kind: 'exact',
      confidenceLevel: 3,
      label: 'NYC office',
      address: '123 Test Street, New York, NY 10001',
      borough: 'manhattan',
      latitude: 40.75,
      longitude: -73.99,
      evidenceDate: '2026-08-07',
    },
  },
}

const fetchedAt = '2026-08-06T15:04:05.000Z'

type GreenhouseJobPayload = {
  id: number
  title: string
  absolute_url: string
  location: { name: string }
  first_published?: string
  content?: string
}

type GreenhousePayload = {
  jobs: GreenhouseJobPayload[]
}

type AshbyJobPayload = {
  id: string
  title: string
  jobUrl: string
  location: string
  secondaryLocations: Array<{ location: string }>
  isListed: boolean
  workplaceType: string
  publishedAt?: string
  team?: string
  department?: string
  descriptionHtml?: string
  compensation?: { summary: string }
}

type AshbyPayload = {
  jobs: AshbyJobPayload[]
}

type LeverJobPayload = {
  id: string
  text: string
  hostedUrl: string
  categories: {
    location: string | null
    allLocations: string[]
    team?: string
    department?: string
  }
  workplaceType: string
  createdAt?: number
  descriptionPlain?: string
  salaryRange?: { min: number; max: number }
}

type LeverPayload = LeverJobPayload[]

const greenhouseConfig = { provider: 'greenhouse', boardToken: 'fixture-board' } as const
const greenhousePayload: GreenhousePayload = {
  jobs: [
    {
      id: 101,
      title: 'Greenhouse Engineer',
      absolute_url: 'http://boards.greenhouse.io/fixture/jobs/101?source=contract',
      location: { name: 'New York, New York, United States' },
      first_published: '2026-08-01T09:30:00-04:00',
      content: '<p>Not part of the normalized contract.</p>',
    },
    {
      id: 102,
      title: 'Remote Greenhouse Engineer',
      absolute_url: 'https://boards.greenhouse.io/fixture/jobs/102',
      location: { name: 'Remote - US' },
    },
  ],
}

const ashbyConfig = { provider: 'ashby', boardName: 'fixture-board' } as const
const ashbyPayload: AshbyPayload = {
  jobs: [
    {
      id: 'job-1',
      title: 'Ashby Designer',
      jobUrl: 'https://jobs.ashbyhq.com/fixture/job-1?source=contract',
      location: 'Remote - US',
      secondaryLocations: [
        { location: 'Manhattan, New York' },
        { location: 'Toronto, Canada' },
      ],
      isListed: true,
      workplaceType: 'Hybrid',
      publishedAt: '2026-08-02T14:00:00.000Z',
      team: 'Product Design',
      department: 'Product',
      descriptionHtml: '<p>Not part of the normalized contract.</p>',
      compensation: { summary: '$1' },
    },
    {
      id: 'job-2',
      title: 'Remote Ashby Designer',
      jobUrl: 'https://jobs.ashbyhq.com/fixture/job-2',
      location: 'Remote - US',
      secondaryLocations: [],
      isListed: true,
      workplaceType: 'Remote',
    },
    {
      id: 'job-3',
      title: 'Unlisted Ashby Designer',
      jobUrl: 'https://jobs.ashbyhq.com/fixture/job-3',
      location: 'NYC',
      secondaryLocations: [],
      isListed: false,
      workplaceType: 'OnSite',
    },
  ],
}

const leverConfig = { provider: 'lever', site: 'fixture-board' } as const
const leverPayload: LeverPayload = [
  {
    id: 'job-1',
    text: 'Lever Analyst',
    hostedUrl: 'https://jobs.lever.co/fixture/job-1?source=contract',
    categories: {
      location: null,
      allLocations: ['Remote - US', 'New York, NY'],
      team: 'Analytics',
      department: 'Operations',
    },
    workplaceType: 'onsite',
    createdAt: 1_786_032_000_000,
    descriptionPlain: 'Not part of the normalized contract.',
    salaryRange: { min: 1, max: 2 },
  },
  {
    id: 'job-2',
    text: 'Remote Lever Analyst',
    hostedUrl: 'https://jobs.lever.co/fixture/job-2',
    categories: {
      location: 'Remote - US',
      allLocations: ['Remote - US'],
    },
    workplaceType: 'remote',
  },
]

const cases = [
  {
    provider: 'greenhouse',
    boardId: greenhouseConfig.boardToken,
    providerJobId: '101',
    canonicalUrl: 'https://boards.greenhouse.io/fixture/jobs/101?source=contract',
    locationLabel: 'New York, New York, United States',
    workplaceType: 'unknown',
    team: undefined,
    department: undefined,
    publishedAt: '2026-08-01T09:30:00-04:00',
    parse: () => parseGreenhouseBoard(greenhousePayload, greenhouseConfig, company, fetchedAt),
    parseMalformed: () => parseGreenhouseBoard(null, greenhouseConfig, company, fetchedAt),
  },
  {
    provider: 'ashby',
    boardId: ashbyConfig.boardName,
    providerJobId: 'job-1',
    canonicalUrl: 'https://jobs.ashbyhq.com/fixture/job-1?source=contract',
    locationLabel: 'Manhattan, New York',
    workplaceType: 'hybrid',
    team: 'Product Design',
    department: 'Product',
    publishedAt: '2026-08-02T14:00:00.000Z',
    parse: () => parseAshbyBoard(ashbyPayload, ashbyConfig, company, fetchedAt),
    parseMalformed: () => parseAshbyBoard(null, ashbyConfig, company, fetchedAt),
  },
  {
    provider: 'lever',
    boardId: leverConfig.site,
    providerJobId: 'job-1',
    canonicalUrl: 'https://jobs.lever.co/fixture/job-1?source=contract',
    locationLabel: 'New York, NY',
    workplaceType: 'onsite',
    team: 'Analytics',
    department: 'Operations',
    publishedAt: undefined,
    parse: () => parseLeverBoard(leverPayload, leverConfig, company, fetchedAt),
    parseMalformed: () => parseLeverBoard(null, leverConfig, company, fetchedAt),
  },
] as const

afterEach(() => vi.restoreAllMocks())

describe('job-board adapter contract', () => {
  it.each(cases)('$provider normalizes one eligible job', (contractCase) => {
    const snapshot = contractCase.parse()
    expect(assertBoardSnapshot(snapshot)).toBe(snapshot)

    expect(snapshot).toMatchObject({
      cacheKey: `${contractCase.provider}:${contractCase.boardId}`,
      companyId: company.id,
      provider: contractCase.provider,
      fetchedAt,
    })
    expect(snapshot.jobs).toHaveLength(1)

    const job = snapshot.jobs[0]
    expect(job).toMatchObject({
      id: `${contractCase.provider}:${contractCase.boardId}:${contractCase.providerJobId}`,
      companyId: company.id,
      source: contractCase.provider,
      sourceUrl: contractCase.canonicalUrl,
      locationLabel: contractCase.locationLabel,
      capturedAt: '2026-08-06',
      workplaceType: contractCase.workplaceType,
      borough: 'manhattan',
      locationRuleId: 'alias.manhattan',
      locationRuleVersion: LOCATION_RULE_VERSION,
    })

    for (const key of ['team', 'department'] as const) {
      const expectedValue = contractCase[key]
      if (expectedValue === undefined) {
        expect(job).not.toHaveProperty(key)
      } else {
        expect(job).toHaveProperty(key, expectedValue)
      }
    }

    if (contractCase.publishedAt === undefined) {
      expect(job).not.toHaveProperty('publishedAt')
    } else {
      expect(job).toHaveProperty('publishedAt', contractCase.publishedAt)
    }

    expect(job).not.toHaveProperty('salary')
    expect(job).not.toHaveProperty('description')
    expect(job).not.toHaveProperty('descriptionHtml')
    expect(job).not.toHaveProperty('descriptionPlain')
    expect(contractCase.parseMalformed).toThrow()
  })

  it('identifies the Worker honestly when requesting the anonymous Ashby board', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(ashbyPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const controller = new AbortController()

    await fetchAshbyBoard(ashbyConfig, company, controller.signal)

    expect(fetcher).toHaveBeenCalledWith(
      'https://api.ashbyhq.com/posting-api/job-board/fixture-board',
      {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'JobOnAMap/0.1' },
      },
    )
  })

  it('applies a reviewed exact-label override before adapter filtering', () => {
    const payload = {
      jobs: [
        {
          id: 201,
          title: 'Reviewed Location Engineer',
          absolute_url: 'https://boards.greenhouse.io/fixture/jobs/201',
          location: { name: 'Tri-State East Office' },
        },
      ],
    }
    expect(parseGreenhouseBoard(payload, greenhouseConfig, company, fetchedAt).jobs).toEqual([])

    const snapshot = parseGreenhouseBoard(payload, greenhouseConfig, company, fetchedAt, [
      {
        label: 'Tri-State East Office',
        borough: 'queens',
        reason: 'Employer-owned office evidence reviewed for this exact label',
        reviewedAt: '2026-08-07',
      },
    ])
    expect(snapshot.jobs).toMatchObject([
      {
        locationLabel: 'Tri-State East Office',
        borough: 'queens',
        locationRuleId: 'override.reviewed-label',
      },
    ])
  })

  it('rejects a canonical link outside the provider or employer domain', () => {
    expect(() =>
      parseGreenhouseBoard(
        {
          jobs: [
            {
              id: 301,
              title: 'Software Engineer',
              absolute_url: 'https://unrelated.example/phishing',
              location: { name: 'New York, NY' },
            },
          ],
        },
        greenhouseConfig,
        company,
        fetchedAt,
      ),
    ).toThrow(/company or provider host/)
  })

  it('does not upgrade an unverified employer HTTP canonical', () => {
    expect(() =>
      parseGreenhouseBoard(
        {
          jobs: [
            {
              id: 302,
              title: 'Software Engineer',
              absolute_url: 'http://fixture.test/jobs/302',
              location: { name: 'New York, NY' },
            },
          ],
        },
        greenhouseConfig,
        company,
        fetchedAt,
      ),
    ).toThrow(/unverified HTTP host/)
  })
})
