import { describe, expect, it } from 'vitest'
import {
  ROLE_RULE_VERSION,
  classifyRole,
  type RoleClassificationInput,
  type RoleOverride,
} from './classifier'

const familyCases: Array<[RoleClassificationInput, string, string]> = [
  [{ title: 'Senior Software Engineer' }, 'engineering', 'include.engineering'],
  [{ title: 'Machine Learning Engineer' }, 'data-ai', 'include.data-ai'],
  [
    { title: 'Site Reliability Engineer' },
    'infrastructure-sre-devops',
    'include.infrastructure-sre-devops',
  ],
  [{ title: 'Application Security Engineer' }, 'security', 'include.security'],
  [{ title: 'QA Automation Engineer' }, 'it-qa', 'include.it-qa'],
  [{ title: 'Manager, Quality Validation Engineering' }, 'it-qa', 'include.it-qa'],
  [{ title: 'Technical Product Manager' }, 'product', 'include.product'],
  [{ title: 'Senior Product Designer' }, 'product-ux-design', 'include.product-ux-design'],
  [
    { title: 'Solutions Architect' },
    'solutions-architecture-engineering',
    'include.solutions-architecture-engineering',
  ],
  [{ title: 'Technical Support Engineer' }, 'technical-support', 'include.technical-support'],
]

const exclusionCases: Array<[RoleClassificationInput, string]> = [
  [{ title: 'Physical Security Officer' }, 'exclude.physical-security'],
  [{ title: 'Product Marketing Manager' }, 'exclude.product-marketing'],
  [{ title: 'Senior Brand Designer' }, 'exclude.non-product-design'],
  [{ title: 'Fashion Designer' }, 'exclude.non-product-design'],
  [{ title: 'Customer Support Representative' }, 'exclude.nontechnical-support'],
  [{ title: 'Senior Technical Recruiter' }, 'exclude.talent'],
  [
    { title: 'Account Executive', department: 'Platform Engineering' },
    'exclude.non-technical-title',
  ],
  [
    { title: 'Partnerships Manager', team: 'Data Science' },
    'exclude.non-technical-title',
  ],
  [
    { title: 'Security Sales Manager', department: 'Cybersecurity' },
    'exclude.non-technical-title',
  ],
  [
    { title: 'Manager, Strategic Sourcing, AI Infrastructure & Services' },
    'exclude.non-technical-title',
  ],
  [{ title: 'Civil Engineer' }, 'exclude.non-software-engineering'],
  [{ title: 'Mechanical Engineer, Building Systems' }, 'exclude.non-software-engineering'],
  [{ title: 'Engineer' }, 'exclude.ambiguous'],
  [{ title: 'Designer' }, 'exclude.ambiguous'],
  [{ title: 'Support Specialist' }, 'exclude.ambiguous'],
]

describe('extended-technology role classifier', () => {
  it.each(familyCases)('classifies $0.title', (input, roleFamily, ruleId) => {
    expect(classifyRole(input)).toEqual({
      eligible: true,
      roleFamily,
      ruleId,
      ruleVersion: ROLE_RULE_VERSION,
    })
  })

  it.each(exclusionCases)('rejects $0.title', (input, ruleId) => {
    expect(classifyRole(input)).toEqual({
      eligible: false,
      ruleId,
      ruleVersion: ROLE_RULE_VERSION,
    })
  })

  it('keeps exclusion precedence and technical-context exceptions for overlapping titles', () => {
    expect(classifyRole({ title: 'Physical Security Engineer' })).toMatchObject({
      eligible: false,
      ruleId: 'exclude.physical-security',
    })
    expect(
      classifyRole({ title: 'Product Marketing Manager', department: 'Product Engineering' }),
    ).toMatchObject({ eligible: false, ruleId: 'exclude.product-marketing' })
    expect(classifyRole({ title: 'Civil Engineer', team: 'Software Engineering' })).toMatchObject({
      eligible: true,
      roleFamily: 'engineering',
      ruleId: 'include.engineering',
    })
    expect(
      classifyRole({ title: 'Customer Support Representative', team: 'API Support' }),
    ).toMatchObject({
      eligible: true,
      roleFamily: 'technical-support',
      ruleId: 'include.technical-support',
    })
  })

  it('uses team and department as bounded supporting metadata', () => {
    expect(classifyRole({ title: 'Director', department: 'Data Science' })).toMatchObject({
      eligible: true,
      roleFamily: 'data-ai',
    })
    expect(classifyRole({ title: 'Manager', team: 'Software Engineering' })).toMatchObject({
      eligible: true,
      roleFamily: 'engineering',
    })
  })

  it('applies an exact reviewed provider-job override with provenance', () => {
    const overrides: RoleOverride[] = [
      {
        providerJobId: 'job-123',
        decision: 'include',
        roleFamily: 'product',
        reason: 'Reviewed title is internal shorthand for a technical product role.',
        reviewedAt: '2026-08-06',
      },
    ]

    expect(classifyRole({ providerJobId: 'job-123', title: 'Lead' }, overrides)).toEqual({
      eligible: true,
      roleFamily: 'product',
      ruleId: 'override.reviewed-include',
      ruleVersion: ROLE_RULE_VERSION,
    })
  })
})
