import { describe, expect, it, vi } from 'vitest'
import {
  LOCATION_RULE_VERSION,
  classifyNycLocation,
  findEligibleNycLocation,
  type LocationOverride,
} from './location'

const eligibleCases = [
  ['New York City', 'manhattan', 'alias.manhattan'],
  ['New York, NY', 'manhattan', 'alias.manhattan'],
  ['New York, New York, United States', 'manhattan', 'alias.manhattan'],
  ['New York County', 'manhattan', 'alias.manhattan'],
  ['Manhattan', 'manhattan', 'alias.manhattan'],
  ['Brooklyn, NY', 'brooklyn', 'alias.brooklyn'],
  ['Kings County, New York', 'brooklyn', 'alias.brooklyn'],
  ['Queens, NY', 'queens', 'alias.queens'],
  ['Long Island City, New York', 'queens', 'alias.queens'],
  ['The Bronx, NY', 'bronx', 'alias.bronx'],
  ['Bronx County', 'bronx', 'alias.bronx'],
  ['Staten Island, NY', 'staten-island', 'alias.staten-island'],
  ['Richmond County, New York', 'staten-island', 'alias.staten-island'],
  ['Office 10001', 'manhattan', 'zip.manhattan'],
  ['Office 11201', 'brooklyn', 'zip.brooklyn'],
  ['Office 11370', 'queens', 'zip.queens'],
  ['Office 10451', 'bronx', 'zip.bronx'],
  ['Office 10301', 'staten-island', 'zip.staten-island'],
] as const

const excludedCases = [
  ['New York State', 'exclude.state-only'],
  ['Remote - New York', 'exclude.remote-new-york'],
  ['New York - Remote', 'exclude.remote-new-york'],
  ['Greater New York Metro Area', 'exclude.metro'],
  ['Jersey City, New Jersey', 'exclude.outside-city'],
  ['Nassau County, Long Island', 'exclude.outside-city'],
  ['Suffolk County, NY', 'exclude.outside-city'],
  ['Long Island, NY', 'exclude.outside-city'],
  ['New York', 'exclude.ambiguous-new-york'],
  ['NY', 'exclude.no-five-borough-evidence'],
  ['Remote - US', 'exclude.no-five-borough-evidence'],
] as const

describe('five-borough location classifier', () => {
  it.each(eligibleCases)('classifies %s as %s', (label, borough, ruleId) => {
    expect(classifyNycLocation([label])).toEqual({
      eligible: true,
      borough,
      label,
      ruleId,
      ruleVersion: LOCATION_RULE_VERSION,
    })
  })

  it.each(excludedCases)('rejects %s', (label, ruleId) => {
    expect(classifyNycLocation([label])).toEqual({
      eligible: false,
      ruleId,
      ruleVersion: LOCATION_RULE_VERSION,
    })
  })

  it('rejects contradictory remote-New-York and physical-borough labels', () => {
    expect(classifyNycLocation(['Remote - New York', 'Brooklyn, NY'])).toEqual({
      eligible: false,
      ruleId: 'exclude.remote-new-york',
      ruleVersion: LOCATION_RULE_VERSION,
    })
    expect(classifyNycLocation(['Brooklyn, NY', 'Remote - New York'])).toEqual({
      eligible: false,
      ruleId: 'exclude.remote-new-york',
      ruleVersion: LOCATION_RULE_VERSION,
    })
    expect(findEligibleNycLocation(['Remote - New York', 'Brooklyn, NY'])).toBeUndefined()
  })

  it('classifies each label once while retaining first-eligible precedence', () => {
    const toLowerCase = vi.spyOn(String.prototype, 'toLowerCase')

    try {
      expect(classifyNycLocation(['New York State', 'Brooklyn, NY', 'Queens, NY'])).toEqual({
        eligible: true,
        borough: 'brooklyn',
        label: 'Brooklyn, NY',
        ruleId: 'alias.brooklyn',
        ruleVersion: LOCATION_RULE_VERSION,
      })
      expect(toLowerCase).toHaveBeenCalledTimes(3)
    } finally {
      toLowerCase.mockRestore()
    }
  })

  it('returns the first ordinary exclusion and preserves the empty fallback', () => {
    expect(classifyNycLocation(['New York State', 'Greater New York Metro Area'])).toEqual({
      eligible: false,
      ruleId: 'exclude.state-only',
      ruleVersion: LOCATION_RULE_VERSION,
    })
    expect(classifyNycLocation(['Greater New York Metro Area', 'New York State'])).toEqual({
      eligible: false,
      ruleId: 'exclude.metro',
      ruleVersion: LOCATION_RULE_VERSION,
    })
    expect(classifyNycLocation([])).toEqual({
      eligible: false,
      ruleId: 'exclude.no-five-borough-evidence',
      ruleVersion: LOCATION_RULE_VERSION,
    })
  })

  it('uses an exact reviewed neighborhood override before generic exclusions', () => {
    const overrides: LocationOverride[] = [
      {
        label: 'DUMBO',
        borough: 'brooklyn',
        reason: 'Employer careers page identifies this label as its Brooklyn office.',
        reviewedAt: '2026-08-06',
      },
    ]

    expect(classifyNycLocation(['DUMBO'], overrides)).toEqual({
      eligible: true,
      borough: 'brooklyn',
      label: 'DUMBO',
      ruleId: 'override.reviewed-label',
      ruleVersion: LOCATION_RULE_VERSION,
    })
    expect(classifyNycLocation(['Remote - New York', 'DUMBO'], overrides)).toEqual({
      eligible: true,
      borough: 'brooklyn',
      label: 'DUMBO',
      ruleId: 'override.reviewed-label',
      ruleVersion: LOCATION_RULE_VERSION,
    })
  })
})
