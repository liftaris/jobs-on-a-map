import { describe, expect, it } from 'vitest'
import type { AnchoredCompany, PublishedJob } from '../types'
import {
  FEED_SCHEMA_VERSION,
  type CompanyEnvelope,
  type FeedCompletion,
  type FeedErrorRecord,
  type FeedHeader,
  type FeedRecord,
} from './protocol'
import { assertFeedRecord, assertFeedStream } from './validation'

type AnchoredCompanyEnvelope = CompanyEnvelope & {
  company: AnchoredCompany
}

function company(): AnchoredCompany {
  return {
    id: 'synthetic-labs',
    name: 'Synthetic Labs',
    domain: 'synthetic.test',
    logoPath: '/logos/synthetic-labs.svg',
    location: {
      state: 'anchored',
      office: {
        kind: 'exact',
        confidenceLevel: 3,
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

function publishedJob(id = 'greenhouse:synthetic-labs:job-1'): PublishedJob {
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

function header(): FeedHeader {
  return {
    type: 'feed',
    schemaVersion: FEED_SCHEMA_VERSION,
    runId: 'run-1',
    generatedAt: '2026-08-06T12:30:00.000Z',
    status: 'complete',
  }
}

function companyRecord(sequence = 1): AnchoredCompanyEnvelope {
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

function completion(companyCount = 1, errorCount = 0): FeedCompletion {
  return {
    type: 'completion',
    schemaVersion: FEED_SCHEMA_VERSION,
    runId: 'run-1',
    companyCount,
    errorCount,
  }
}

function errorRecord(sequence = 2): FeedErrorRecord {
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
  it('uses feed schema version 5', () => {
    expect(FEED_SCHEMA_VERSION).toBe(5)
  })

  it('accepts a complete self-contained stream and each standalone record', () => {
    const records: FeedRecord[] = [header(), companyRecord(), completion()]

    for (const record of records) expect(assertFeedRecord(record)).toBe(record)
    expect(() => assertFeedStream(records)).not.toThrow()
  })

  it('supports a cold partial stream with a sanitized error and continuation cursor', () => {
    const records: FeedRecord[] = [
      { ...header(), status: 'partial' },
      companyRecord(),
      errorRecord(),
      { type: 'continuation', schemaVersion: FEED_SCHEMA_VERSION, runId: 'run-1', afterSequence: 2 },
    ]

    expect(() => assertFeedStream(records)).not.toThrow()
  })

  it('accepts anchored companies with an omitted domain', () => {
    const record = companyRecord()
    delete record.company.domain

    expect(() => assertFeedRecord(record)).not.toThrow()
  })

  it('accepts unanchored companies without domain, logo, board, or office fields', () => {
    const record: CompanyEnvelope = {
      ...companyRecord(),
      company: {
        id: 'unanchored-labs',
        name: 'Unanchored Labs',
        location: { state: 'unanchored' },
      },
      jobs: [{ ...publishedJob(), companyId: 'unanchored-labs' }],
    }

    expect(() => assertFeedStream([header(), record, completion()])).not.toThrow()
  })

  it('accepts addressed unanchored companies without placement', () => {
    const record: CompanyEnvelope = {
      ...companyRecord(),
      company: {
        ...company(),
        location: {
          state: 'unanchored',
          office: {
            kind: 'exact',
            confidenceLevel: 2,
            label: 'New York office',
            address: '10 Test Street, Brooklyn, NY 11201',
            evidenceDate: '2026-08-07',
          },
        },
      },
    }

    expect(() => assertFeedRecord(record)).not.toThrow()
  })

  it('rejects unanchored companies with coordinate fields', () => {
    for (const extra of [
      { latitude: 40.7 },
      { longitude: -74 },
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

  it('rejects centroid anchors from the feed', () => {
    const centroid = companyRecord()
    Object.assign(centroid.company.location.office, {
      kind: 'borough-centroid',
      address: null,
    })
    expect(() => assertFeedStream([header(), centroid, completion()])).toThrow(/kind must be exact/i)
  })

  it('rejects a city centroid anchor from the feed', () => {
    const centroid = companyRecord()
    Object.assign(centroid.company.location.office, {
      kind: 'city-centroid',
      address: null,
      borough: null,
    })

    expect(() => assertFeedRecord(centroid)).toThrow(/kind must be exact/i)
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
