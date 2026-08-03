import { describe, expect, it } from 'vitest'
import { dataset, validateDataset } from './jobs'


describe('job snapshot', () => {
  it('meets the PoC coverage contract', () => {
    expect(dataset.companies).toHaveLength(20)
    expect(dataset.jobs.length).toBeGreaterThanOrEqual(100)
    expect(dataset.jobs.length).toBeLessThanOrEqual(300)
  })

  it('passes structural validation', () => {
    expect(validateDataset(dataset)).toEqual([])
  })

  it('contains every selected company in the result set', () => {
    const companyIds = new Set(dataset.jobs.map((job) => job.companyId))
    expect(companyIds.size).toBe(dataset.companies.length)
  })

  it('keeps coordinates inside the NYC map bounds', () => {
    for (const company of dataset.companies) {
      expect(company.office.latitude).toBeGreaterThanOrEqual(40.68)
      expect(company.office.latitude).toBeLessThanOrEqual(40.88)
      expect(company.office.longitude).toBeGreaterThanOrEqual(-74.04)
      expect(company.office.longitude).toBeLessThanOrEqual(-73.9)
    }
  })

  it('contains exact co-tenant anchors for marker fan-out coverage', () => {
    const byId = new Map(dataset.companies.map((company) => [company.id, company]))
    expect(byId.get('doubleverify')?.office).toMatchObject({
      latitude: byId.get('glossier')?.office.latitude,
      longitude: byId.get('glossier')?.office.longitude,
    })
    expect(byId.get('peloton')?.office).toMatchObject({
      latitude: byId.get('lyft')?.office.latitude,
      longitude: byId.get('lyft')?.office.longitude,
    })
  })
})
