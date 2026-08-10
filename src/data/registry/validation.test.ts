import { describe, expect, it } from 'vitest'
import type { AnchorEvidence } from './types'
import { assertApprovedEmployer, assertApprovedEmployerRegistry } from './validation'

function approvedEmployer(sequence = 1) {
  return {
    sequence,
    id: 'synthetic-labs',
    name: 'Synthetic Labs',
    domain: 'synthetic.test',
    logo: {
      path: '/logos/synthetic-labs.svg',
      sourceUrl: 'https://synthetic.test/brand',
      sha256: 'a'.repeat(64),
      mediaType: 'image/png' as const,
      width: 32,
      height: 32,
      verifiedAt: '2026-08-06',
    },
    anchor: {
      kind: 'exact',
      confidence: 'verified',
      label: 'Brooklyn office',
      address: '10 Test Street, Brooklyn, NY 11201',
      borough: 'brooklyn',
      latitude: 40.695,
      longitude: -73.99,
      evidence: [
        {
          url: 'https://synthetic.test/contact',
          kind: 'office',
          verifiedAt: '2026-08-06',
        },
      ],
      reviewedAt: '2026-08-06',
    },
    board: {
      provider: 'greenhouse',
      boardToken: 'synthetic-labs',
      sourceUrl: 'https://boards.greenhouse.io/synthetic-labs',
      verifiedAt: '2026-08-06',
    },
    representativeRole: {
      providerJobId: 'job-1',
      title: 'Software Engineer',
      location: 'Brooklyn, NY',
      url: 'https://boards.greenhouse.io/synthetic-labs/jobs/job-1',
      roleFamily: 'engineering',
      ruleId: 'include.engineering',
      ruleVersion: '2026-08-07.1',
    },
    locationOverrides: [
      {
        label: 'DUMBO, New York',
        borough: 'brooklyn',
        reason: 'Employer careers page identifies the Brooklyn office.',
        reviewedAt: '2026-08-06',
      },
    ],
    roleOverrides: [
      {
        providerJobId: 'job-1',
        decision: 'include',
        roleFamily: 'engineering',
        reason: 'Reviewed exact provider job title and team.',
        reviewedAt: '2026-08-06',
      },
    ],
  }
}

describe('approved employer registry validation', () => {
  it('accepts one evidence-complete supported employer without adding evidence to Company', () => {
    const employer = approvedEmployer()

    expect(assertApprovedEmployer(employer)).toBe(employer)
    expect(assertApprovedEmployerRegistry([employer])).toEqual([employer])
  })

  it('accepts centroid anchors without a logo or fabricated street address', () => {
    const employer = approvedEmployer()
    Reflect.deleteProperty(employer, 'logo')
    Object.assign(employer.anchor, {
      kind: 'borough-centroid',
      confidence: 'borough',
      address: null,
      evidence: [
        {
          url: employer.representativeRole.url,
          kind: 'posting-location',
          verifiedAt: '2026-08-06',
        },
      ],
    })

    expect(assertApprovedEmployer(employer)).toBe(employer)
  })

  it('accepts office-address as canonical anchor evidence', () => {
    const employer = approvedEmployer()
    const evidence: AnchorEvidence = {
      url: 'https://directory.example/synthetic-office',
      kind: 'office-address',
      verifiedAt: '2026-08-06',
    }
    Object.assign(employer.anchor, { confidence: 'likely', evidence: [evidence] })

    expect(assertApprovedEmployer(employer)).toBe(employer)
  })

  it('rejects an exact address attached to a centroid anchor', () => {
    const employer = approvedEmployer()
    Object.assign(employer.anchor, {
      kind: 'borough-centroid',
      confidence: 'borough',
    })

    expect(() => assertApprovedEmployer(employer)).toThrow(/address.*null/i)
  })

  it.each([
    ['logo source URL', (value: ReturnType<typeof approvedEmployer>) => (value.logo.sourceUrl = 'http://synthetic.test/brand')],
    ['office evidence URL', (value: ReturnType<typeof approvedEmployer>) => (value.anchor.evidence[0]!.url = 'https://user:secret@synthetic.test/contact')],
    ['third-party office evidence', (value: ReturnType<typeof approvedEmployer>) => (value.anchor.evidence[0]!.url = 'https://directory.example/synthetic')],
    ['board source URL', (value: ReturnType<typeof approvedEmployer>) => (value.board.sourceUrl = 'https://synthetic.test/careers/../jobs')],
    ['third-party board source', (value: ReturnType<typeof approvedEmployer>) => (value.board.sourceUrl = 'https://directory.example/jobs')],
    ['mismatched provider board source', (value: ReturnType<typeof approvedEmployer>) => (value.board.sourceUrl = 'https://boards.greenhouse.io/other-board')],
    ['non-NYC latitude', (value: ReturnType<typeof approvedEmployer>) => (value.anchor.latitude = 0)],
    ['logo verification date', (value: ReturnType<typeof approvedEmployer>) => (value.logo.verifiedAt = '2026-02-30')],
    ['office verification date', (value: ReturnType<typeof approvedEmployer>) => (value.anchor.evidence[0]!.verifiedAt = '2026-08-06T12:00:00Z')],
    ['board verification date', (value: ReturnType<typeof approvedEmployer>) => (value.board.verifiedAt = 'August 6, 2026')],
    ['override review date', (value: ReturnType<typeof approvedEmployer>) => (value.roleOverrides![0]!.reviewedAt = '2026-13-01')],
  ])('rejects malformed %s evidence', (_label, mutate) => {
    const employer = approvedEmployer()
    mutate(employer)

    expect(() => assertApprovedEmployer(employer)).toThrow()
  })

  it('rejects undeclared keys at registry evidence boundaries', () => {
    const employer = approvedEmployer()
    Object.assign(employer.anchor.evidence[0]!, { note: 'not declared' })

    expect(() => assertApprovedEmployer(employer)).toThrow(/undeclared key/i)
  })

  it('requires a family only for reviewed include overrides', () => {
    const missingFamily = approvedEmployer()
    Reflect.deleteProperty(missingFamily.roleOverrides![0]!, 'roleFamily')

    const excludedWithFamily = approvedEmployer()
    excludedWithFamily.roleOverrides![0]!.decision = 'exclude'

    expect(() => assertApprovedEmployer(missingFamily)).toThrow(/roleFamily/i)
    expect(() => assertApprovedEmployer(excludedWithFamily)).toThrow(/must be omitted/i)
  })

  it('rejects duplicate company IDs and stable registry sequences', () => {
    const first = approvedEmployer(1)
    const duplicateId = { ...approvedEmployer(2), sequence: 2 }
    const duplicateSequence = approvedEmployer(1)
    duplicateSequence.id = 'other-labs'
    duplicateSequence.domain = 'other.test'
    duplicateSequence.anchor.evidence[0]!.url = 'https://other.test/contact'

    expect(() => assertApprovedEmployerRegistry([first, duplicateId])).toThrow(/duplicate company id/i)
    expect(() => assertApprovedEmployerRegistry([first, duplicateSequence])).toThrow(
      /duplicate registry sequence/i,
    )
  })
})
