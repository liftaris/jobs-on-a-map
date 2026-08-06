import { describe, expect, it } from 'vitest'
import { testDataset } from '@/test/fixtures/job-dataset'
import { createJobRepository, normalizeQuery } from './repository'

const repository = createJobRepository(testDataset)

describe('normalizeQuery', () => {
  it('trims, lowercases, and collapses whitespace', () => {
    expect(normalizeQuery('  Product   DESIGNER ')).toBe('product designer')
  })
})

describe('job repository', () => {
  it('returns every job for an empty query', () => {
    expect(repository.search({ query: '' })).toHaveLength(testDataset.jobs.length)
  })

  it('matches titles case-insensitively', () => {
    const results = repository.search({ query: 'ENGINEER' })
    expect(results.length).toBeGreaterThan(0)
    expect(results.every((job) => job.title.toLowerCase().includes('engineer'))).toBe(true)
  })

  it('matches company names', () => {
    const results = repository.search({ query: 'Squarespace' })
    expect(results.length).toBeGreaterThan(0)
    expect(results.every((job) => job.companyId === 'squarespace')).toBe(true)
  })

  it('applies company focus after keyword matching', () => {
    const results = repository.search({ query: 'engineer', companyId: 'cockroach-labs' })
    expect(results.length).toBeGreaterThan(0)
    expect(results.every((job) => job.companyId === 'cockroach-labs')).toBe(true)
  })

  it('groups results in dataset company order with stable title ordering', () => {
    const groups = repository.groupByCompany(repository.search({ query: '' }))
    expect(groups[0]?.company.id).toBe(testDataset.companies[0]?.id)
    for (const group of groups) {
      const titles = group.jobs.map((job) => job.title)
      expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)))
    }
  })
})
