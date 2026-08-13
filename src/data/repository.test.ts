import { describe, expect, it, vi } from 'vitest'
import { testDataset } from '@/test/fixtures/job-dataset'
import { createJobRepository, normalizeQuery } from './repository'
import type { Dataset } from './types'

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

  it('normalizes each job haystack once when the repository is created', () => {
    const normalize = vi.spyOn(String.prototype, 'normalize')

    try {
      const indexedRepository = createJobRepository(testDataset)
      const indexedCalls = normalize.mock.calls.length

      expect(indexedCalls).toBe(testDataset.jobs.length)
      indexedRepository.search({ query: 'engineer' })
      indexedRepository.search({ query: 'Squarespace' })
      expect(normalize).toHaveBeenCalledTimes(indexedCalls + 2)
    } finally {
      normalize.mockRestore()
    }
  })

  it('groups results in dataset company order with stable title ordering', () => {
    const groups = repository.groupByCompany(repository.search({ query: '' }))
    expect(groups[0]?.company.id).toBe(testDataset.companies[0]?.id)
    for (const group of groups) {
      const titles = group.jobs.map((job) => job.title)
      expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)))
    }
  })

  it('includes unanchored companies in search, counts, and grouping', () => {
    const dataset: Dataset = {
      ...testDataset,
      companies: [
        ...testDataset.companies,
        {
          id: 'unanchored-labs',
          name: 'Unanchored Labs',
          location: { state: 'unanchored' },
        },
      ],
      jobs: [
        ...testDataset.jobs,
        {
          id: 'unanchored-labs-engineer',
          companyId: 'unanchored-labs',
          title: 'Map Data Engineer',
          locationLabel: 'New York, NY',
          workplaceType: 'hybrid',
          source: 'company',
          sourceUrl: 'https://jobs.example.test/unanchored-labs-engineer',
          capturedAt: '2026-01-15',
        },
      ],
    }
    const indexedRepository = createJobRepository(dataset)
    const results = indexedRepository.search({ query: 'Unanchored' })
    const groups = indexedRepository.groupByCompany(results)

    expect(results).toEqual([expect.objectContaining({ companyId: 'unanchored-labs' })])
    expect(indexedRepository.countByCompany(results).get('unanchored-labs')).toBe(1)
    expect(groups).toEqual([
      {
        company: expect.objectContaining({
          id: 'unanchored-labs',
          location: { state: 'unanchored' },
        }),
        jobs: [expect.objectContaining({ id: 'unanchored-labs-engineer' })],
      },
    ])
  })
})
