import { describe, expect, it } from 'vitest'

import type { JsonRecord, ParsedJson } from '../types'
import { assertCompanySeedArtifact } from './validation'

const SOURCE = {
  provider: 'greenhouse',
  sourceKey: 'example-board',
  sourceUrl: 'https://boards.greenhouse.io/example',
  verifiedAt: '2026-08-16',
  config: {
    representativeRole: {
      providerJobId: 'job-1',
      title: 'Software Engineer',
      location: 'New York, NY',
      url: 'https://boards.greenhouse.io/example/jobs/1',
      roleFamily: 'engineering',
      ruleId: 'role-v1',
      ruleVersion: '1',
    },
    locationOverrides: [
      {
        label: 'New York, NY',
        borough: 'manhattan',
        reason: 'Reviewed NYC location',
        reviewedAt: '2026-08-16',
      },
    ],
    roleOverrides: [
      {
        providerJobId: 'job-2',
        decision: 'include',
        roleFamily: 'engineering',
        reason: 'Reviewed engineering role',
        reviewedAt: '2026-08-16',
      },
    ],
  },
} satisfies JsonRecord

const COMPANY = {
  sequence: 1,
  id: 'example',
  name: 'Example',
  domain: 'example.com',
  evidenceDomains: ['careers.example.com'],
  logo: {
    path: '/logos/example.png',
    sourceUrl: 'https://example.com/logo.png',
    sha256: 'abc123',
    mediaType: 'image/png',
    width: 64,
    height: 64,
    verifiedAt: '2026-08-16',
  },
  aliases: [
    {
      adapterId: 'greenhouse',
      sourceEmployerId: 'example-board',
      observedName: 'Example',
      observedDomain: 'example.com',
    },
  ],
  sources: [SOURCE],
} satisfies JsonRecord

function artifact(company: JsonRecord = COMPANY): ParsedJson {
  return {
    schemaVersion: 1,
    seedVersion: 'test-seed',
    generatedOn: '2026-08-16',
    companyCount: 1,
    companies: [company],
  }
}

describe('company seed validation', () => {
  it('accepts fully validated optional company and source configuration', () => {
    expect(assertCompanySeedArtifact(artifact()).companies).toHaveLength(1)
  })

  it.each([
    {
      name: 'a malformed logo',
      company: { ...COMPANY, logo: 'not-a-logo-object' },
      error: /companies\[0\]\.logo must be an object/,
    },
    {
      name: 'a non-domain evidence entry',
      company: { ...COMPANY, evidenceDomains: [42] },
      error: /companies\[0\]\.evidenceDomains\[0\] must be a non-empty string/,
    },
    {
      name: 'a malformed location override',
      company: {
        ...COMPANY,
        sources: [
          {
            ...SOURCE,
            config: { ...SOURCE.config, locationOverrides: [false] },
          },
        ],
      },
      error: /locationOverrides\[0\] must be an object/,
    },
    {
      name: 'an included role override without a role family',
      company: {
        ...COMPANY,
        sources: [
          {
            ...SOURCE,
            config: {
              ...SOURCE.config,
              roleOverrides: [
                {
                  providerJobId: 'job-2',
                  decision: 'include',
                  reason: 'Missing family',
                  reviewedAt: '2026-08-16',
                },
              ],
            },
          },
        ],
      },
      error: /roleOverrides\[0\]\.roleFamily must be a supported role family/,
    },
  ])('rejects $name', ({ company, error }) => {
    expect(() => assertCompanySeedArtifact(artifact(company))).toThrow(error)
  })
})
