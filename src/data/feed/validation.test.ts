import { describe, expect, it } from 'vitest'
import { FEED_SCHEMA_VERSION } from './protocol'
import { assertFeedRecord, assertFeedStream } from './validation'

function company() {
  return {
    id: 'synthetic-labs',
    name: 'Synthetic Labs',
    domain: 'synthetic.test',
    logoPath: '/logos/synthetic-labs.svg',
    location: {
      state: 'anchored',
      office: {
        kind: 'exact',
        confidence: 'verified',
        label: 'Brooklyn office',
        address: '10 Test Street, Brooklyn, NY 11201',
        borough: 'brooklyn',
        latitude: 40.695,
        longitude: -73.99,
        evidenceDate: '2026-08-07',
      },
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
    schemaVersion: FEED_SCHEMA_VERSION,
    runId: 'run-1',
    generatedAt: '2026-08-06T12:30:00.000Z',
    status: 'complete',
  }
}

function companyRecord(sequence = 1) {
  return {
    type: 'company',
    schemaVersion: FEED_SCHEMA_VERSION,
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
    schemaVersion: FEED_SCHEMA_VERSION,
    runId: 'run-1',
    companyCount,
    errorCount,
  }
}

function errorRecord(sequence = 2) {
  return {
    type: 'error',
    schemaVersion: FEED_SCHEMA_VERSION,
    sequence,
    companyId: 'failed-labs',
    source: { provider: 'ashby', boardId: 'failed-labs' },
    error: { code: 'board-fetch-failed', message: 'The reviewed board could not be refreshed.' },
  }
}

describe('NDJSON feed validation', () => {
  it('uses feed schema version 4', () => {
    expect(FEED_SCHEMA_VERSION).toBe(4)
  })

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
      { type: 'continuation', schemaVersion: FEED_SCHEMA_VERSION, runId: 'run-1', afterSequence: 2 },
    ]

    expect(() => assertFeedStream(records)).not.toThrow()
  })

  it('accepts anchored companies with an omitted domain', () => {
    const record = companyRecord()
    delete (record.company as { domain?: string }).domain

    expect(() => assertFeedRecord(record)).not.toThrow()
  })

  it('accepts unanchored companies without domain, logo, board, or office fields', () => {
    const record = companyRecord()
    record.company = {
      id: 'unanchored-labs',
      name: 'Unanchored Labs',
      location: { state: 'unanchored' },
    } as typeof record.company
    record.jobs = [{ ...publishedJob(), companyId: 'unanchored-labs' }]

    expect(() => assertFeedStream([header(), record, completion()])).not.toThrow()
  })

  it('rejects unanchored companies with coordinate or office fields', () => {
    for (const extra of [
      { office: company().location.office },
      { latitude: 40.7 },
      { longitude: -74 },
      { location: { state: 'unanchored', office: company().location.office } },
      { location: { state: 'unanchored', latitude: 40.7, longitude: -74 } },
    ]) {
      const record = companyRecord()
      Object.assign(record.company, {
        location: { state: 'unanchored' },
        ...extra,
      })

      expect(() => assertFeedRecord(record)).toThrow(/undeclared key|unanchored|office|latitude|longitude/i)
    }
  })

  it('accepts centroid companies with an omitted or bounded opaque Place ID', () => {
    const centroid = companyRecord()
    Object.assign(centroid.company.location.office, {
      kind: 'borough-centroid',
      confidence: 'borough',
      address: null,
    })
    expect(() => assertFeedStream([header(), centroid, completion()])).not.toThrow()

    for (const officePlaceId of ['x', 'p'.repeat(255)]) {
      const withPlaceId = structuredClone(centroid)
      Object.assign(withPlaceId.company, { officePlaceId })
      expect(() => assertFeedStream([header(), withPlaceId, completion()])).not.toThrow()
    }

    expect(company()).not.toHaveProperty('officePlaceId')
  })

  it('rejects a centroid with a street address', () => {
    const centroid = companyRecord()
    Object.assign(centroid.company.location.office, {
      kind: 'borough-centroid',
      confidence: 'borough',
      address: '10 Test Street, Brooklyn, NY 11201',
    })

    expect(() => assertFeedRecord(centroid)).toThrow(/address.*null/i)
  })

  it.each([
    ['an exact office', 'place-exact'],
    ['a blank value', ''],
    ['a whitespace-only value', '   '],
    ['a padded value', ' place-padded '],
    ['an oversized value', 'p'.repeat(256)],
    ['a non-string value', 42],
  ])('rejects officePlaceId on %s', (_label, officePlaceId) => {
    const record = companyRecord()
    if (_label !== 'an exact office') {
      Object.assign(record.company.location.office, {
        kind: 'city-centroid',
        confidence: 'city',
        address: null,
        borough: null,
      })
    }
    Object.assign(record.company, { officePlaceId })

    expect(() => assertFeedRecord(record)).toThrow(/officePlaceId/i)
  })

  it.each([
    ['placeId', 'provider-place-id'],
    ['googlePlaceId', 'provider-place-id'],
    ['googleAddress', 'Provider-derived address'],
    ['googleLatitude', 40.7],
    ['googleLongitude', -74],
    ['googleName', 'Provider-derived name'],
    ['googlePrimaryType', 'corporate_office'],
  ])('rejects undeclared provider field %s at the Company root', (key, value) => {
    const record = companyRecord()
    Object.assign(record.company, { [key]: value })

    expect(() => assertFeedRecord(record)).toThrow(/undeclared key/i)
  })

  it('rejects provider detail fields nested inside CompanyOffice', () => {
    const record = companyRecord()
    Object.assign(record.company.location.office, {
      googleDisplayName: 'Provider-derived office',
      googleFormattedAddress: 'Provider-derived address',
      googleLocation: { latitude: 40.7, longitude: -74 },
      googleTypes: ['corporate_office'],
    })

    expect(() => assertFeedRecord(record)).toThrow(/undeclared key/i)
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
    ['schema-version drift', () => ({ ...companyRecord(), schemaVersion: 1 })],
    ['non-HTTPS canonical job URL', () => ({ ...companyRecord(), jobs: [{ ...publishedJob(), sourceUrl: 'http://synthetic.test/job' }] })],
    ['credential-bearing job URL', () => ({ ...companyRecord(), jobs: [{ ...publishedJob(), sourceUrl: 'https://user:secret@synthetic.test/job' }] })],
    ['malformed generation timestamp', () => ({ ...header(), generatedAt: '2026-08-06' })],
    ['offsetless last-good timestamp', () => ({ ...companyRecord(), source: { ...companyRecord().source, lastGoodAt: '2026-08-06T12:00:00' } })],
    ['impossible publication timestamp', () => ({ ...companyRecord(), jobs: [{ ...publishedJob(), publishedAt: '2026-02-30T12:00:00Z' }] })],
    ['unsanitized error message', () => ({ ...errorRecord(), error: { code: 'failed', message: 'Request failed at https://provider.test/jobs?token=secret' } })],
    ['unknown record type', () => ({ type: 'mystery', schemaVersion: FEED_SCHEMA_VERSION })],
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
