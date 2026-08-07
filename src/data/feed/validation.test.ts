import { describe, expect, it } from 'vitest'
import { assertFeedRecord, assertFeedStream } from './validation'

function company() {
  return {
    id: 'synthetic-labs',
    name: 'Synthetic Labs',
    domain: 'synthetic.test',
    logoPath: '/logos/synthetic-labs.svg',
    office: {
      label: 'Brooklyn office',
      address: '10 Test Street, Brooklyn, NY 11201',
      latitude: 40.695,
      longitude: -73.99,
    },
  }
}

function publishedJob(id = 'greenhouse:synthetic-labs:job-1') {
  return {
    id,
    companyId: 'synthetic-labs',
    title: 'Platform Engineer',
    locationLabel: 'Brooklyn, NY',
    workplaceType: 'hybrid',
    source: 'greenhouse',
    sourceUrl: 'https://boards.greenhouse.io/synthetic-labs/jobs/job-1',
    publishedAt: '2026-08-05T12:30:00Z',
    capturedAt: '2026-08-06',
    borough: 'brooklyn',
    locationRuleId: 'borough-alias',
    locationRuleVersion: '1',
    roleFamily: 'engineering',
    roleRuleId: 'software-engineering-title',
    roleRuleVersion: '1',
  }
}

function header() {
  return {
    type: 'feed',
    schemaVersion: 1,
    runId: 'run-1',
    generatedAt: '2026-08-06T12:30:00.000Z',
    status: 'complete',
  }
}

function companyRecord(sequence = 1) {
  return {
    type: 'company',
    schemaVersion: 1,
    sequence,
    company: company(),
    jobs: [publishedJob()],
    markerJobCount: 1,
    source: {
      provider: 'greenhouse',
      boardId: 'synthetic-labs',
      lastGoodAt: '2026-08-06T12:29:00.000Z',
      state: 'fresh',
    },
  }
}

function completion(companyCount = 1, errorCount = 0) {
  return {
    type: 'completion',
    schemaVersion: 1,
    runId: 'run-1',
    companyCount,
    errorCount,
  }
}

function errorRecord(sequence = 2) {
  return {
    type: 'error',
    schemaVersion: 1,
    sequence,
    companyId: 'failed-labs',
    source: { provider: 'ashby', boardId: 'failed-labs' },
    error: { code: 'board-fetch-failed', message: 'The reviewed board could not be refreshed.' },
  }
}

describe('NDJSON feed validation', () => {
  it('accepts a complete self-contained stream and each standalone record', () => {
    const records = [header(), companyRecord(), completion()]

    for (const record of records) expect(assertFeedRecord(record)).toBe(record)
    expect(() => assertFeedStream(records)).not.toThrow()
  })

  it('supports a cold partial stream with a sanitized error and continuation cursor', () => {
    const records = [
      { ...header(), status: 'partial' },
      companyRecord(),
      errorRecord(),
      { type: 'continuation', schemaVersion: 1, runId: 'run-1', afterSequence: 2 },
    ]

    expect(() => assertFeedStream(records)).not.toThrow()
  })

  it.each([
    ['header', () => ({ ...header(), extra: true })],
    ['company envelope', () => ({ ...companyRecord(), extra: true })],
    [
      'nested product company',
      () => ({ ...companyRecord(), company: { ...company(), evidence: ['private'] } }),
    ],
    [
      'published job',
      () => ({
        ...companyRecord(),
        jobs: [{ ...publishedJob(), description: 'Raw provider content' }],
      }),
    ],
    [
      'unsupported salary',
      () => ({
        ...companyRecord(),
        jobs: [
          {
            ...publishedJob(),
            salary: { min: 100_000, max: 120_000, currency: 'USD', interval: 'year' },
          },
        ],
      }),
    ],
    [
      'last-good source state',
      () => ({ ...companyRecord(), source: { ...companyRecord().source, raw: true } }),
    ],
    [
      'sanitized error',
      () => ({ ...errorRecord(), error: { ...errorRecord().error, url: 'https://provider.test' } }),
    ],
  ])('rejects undeclared keys on the %s boundary', (_label, createRecord) => {
    expect(() => assertFeedRecord(createRecord())).toThrow(/undeclared key/i)
  })

  it.each([
    ['schema-version drift', () => ({ ...companyRecord(), schemaVersion: 2 })],
    ['non-HTTPS canonical job URL', () => ({ ...companyRecord(), jobs: [{ ...publishedJob(), sourceUrl: 'http://synthetic.test/job' }] })],
    ['credential-bearing job URL', () => ({ ...companyRecord(), jobs: [{ ...publishedJob(), sourceUrl: 'https://user:secret@synthetic.test/job' }] })],
    ['malformed generation timestamp', () => ({ ...header(), generatedAt: '2026-08-06' })],
    ['offsetless last-good timestamp', () => ({ ...companyRecord(), source: { ...companyRecord().source, lastGoodAt: '2026-08-06T12:00:00' } })],
    ['impossible publication timestamp', () => ({ ...companyRecord(), jobs: [{ ...publishedJob(), publishedAt: '2026-02-30T12:00:00Z' }] })],
    ['unsanitized error message', () => ({ ...errorRecord(), error: { code: 'failed', message: 'Request failed at https://provider.test/jobs?token=secret' } })],
    ['unknown record type', () => ({ type: 'mystery', schemaVersion: 1 })],
  ])('rejects %s', (_label, createRecord) => {
    expect(() => assertFeedRecord(createRecord())).toThrow()
  })

  it('rejects duplicate company IDs, stable sequences, and job IDs', () => {
    const secondCompany = companyRecord(2)
    secondCompany.company = { ...secondCompany.company, id: 'other-labs', domain: 'other.test' }
    secondCompany.jobs = [
      {
        ...publishedJob(),
        companyId: 'other-labs',
      },
    ]

    expect(() =>
      assertFeedStream([header(), companyRecord(1), { ...companyRecord(2) }, completion(2)]),
    ).toThrow(/duplicate company id/i)
    expect(() =>
      assertFeedStream([header(), companyRecord(1), { ...secondCompany, sequence: 1 }, completion(2)]),
    ).toThrow(/duplicate sequence/i)
    expect(() =>
      assertFeedStream([header(), companyRecord(1), secondCompany, completion(2)]),
    ).toThrow(/duplicate job id/i)
  })

  it('rejects cross-company jobs and marker count mismatches', () => {
    expect(() =>
      assertFeedStream([
        header(),
        { ...companyRecord(), jobs: [{ ...publishedJob(), companyId: 'other-labs' }] },
        completion(),
      ]),
    ).toThrow(/does not match envelope company/i)
    expect(() =>
      assertFeedStream([header(), { ...companyRecord(), markerJobCount: 2 }, completion()]),
    ).toThrow(/marker job count/i)
  })

  it('rejects completion count and run mismatches', () => {
    expect(() => assertFeedStream([header(), companyRecord(), completion(0)])).toThrow(
      /company count/i,
    )
    expect(() =>
      assertFeedStream([header(), errorRecord(1), { ...completion(0, 1), runId: 'other-run' }]),
    ).toThrow(/run id/i)
  })
})
