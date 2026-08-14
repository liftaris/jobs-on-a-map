import { describe, expect, it } from 'vitest'

import { companyAnchorLabel } from './company-anchor'
import type { Company, CompanyOffice } from './types'

const company: Omit<Company, 'location'> = {
  id: 'example',
  name: 'Example',
  domain: 'example.com',
}

const base = {
  label: 'New York office',
  latitude: 40.75,
  longitude: -73.99,
  evidenceDate: '2026-08-09',
}

const exact = (
  confidence: 'verified' | 'corroborated' | 'likely',
): CompanyOffice => ({
  ...base,
  kind: 'exact',
  confidence,
  address: '1 Main Street, New York, NY 10001',
  borough: 'manhattan',
})

describe('companyAnchorLabel', () => {
  it.each<[CompanyOffice, string]>([
    [exact('verified'), 'Office Address'],
    [exact('corroborated'), 'Office Address'],
    [exact('likely'), 'Likely Office Address'],
  ])('labels $kind / $confidence as %s', (office, expected) => {
    expect(companyAnchorLabel({ ...company, location: { state: 'anchored', office } })).toBe(expected)
  })

  it('labels an unanchored company as a location without claiming an office', () => {
    expect(companyAnchorLabel({ ...company, location: { state: 'unanchored' } })).toBe('Location')
  })
})
