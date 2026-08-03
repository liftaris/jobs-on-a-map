import type { Company, CompanyWithJobs, Dataset, Job } from './types'

export type SearchCriteria = {
  query: string
  companyId?: string
}

export function normalizeQuery(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('en-US')
}

export function createJobRepository(dataset: Dataset) {
  const companyById = new Map(dataset.companies.map((company) => [company.id, company]))
  const companyOrder = new Map(dataset.companies.map((company, index) => [company.id, index]))

  function getCompany(companyId: string): Company | undefined {
    return companyById.get(companyId)
  }

  function search({ query, companyId }: SearchCriteria): Job[] {
    const normalized = normalizeQuery(query)
    const queryTokens = normalized ? normalized.split(' ') : []

    return dataset.jobs.filter((job) => {
      if (companyId && job.companyId !== companyId) return false
      if (queryTokens.length === 0) return true

      const company = companyById.get(job.companyId)
      const haystack = normalizeQuery(`${job.title} ${company?.name ?? ''}`)
      return queryTokens.every((token) => haystack.includes(token))
    })
  }

  function groupByCompany(jobs: Job[]): CompanyWithJobs[] {
    const grouped = new Map<string, Job[]>()
    for (const job of jobs) {
      const companyJobs = grouped.get(job.companyId) ?? []
      companyJobs.push(job)
      grouped.set(job.companyId, companyJobs)
    }

    return [...grouped.entries()]
      .map(([companyId, companyJobs]) => ({
        company: companyById.get(companyId),
        jobs: companyJobs.toSorted((left, right) => left.title.localeCompare(right.title)),
      }))
      .filter((group): group is CompanyWithJobs => Boolean(group.company))
      .toSorted(
        (left, right) =>
          (companyOrder.get(left.company.id) ?? Number.MAX_SAFE_INTEGER) -
          (companyOrder.get(right.company.id) ?? Number.MAX_SAFE_INTEGER),
      )
  }

  function countByCompany(jobs: Job[]): Map<string, number> {
    const counts = new Map<string, number>()
    for (const job of jobs) counts.set(job.companyId, (counts.get(job.companyId) ?? 0) + 1)
    return counts
  }

  return {
    getCompany,
    search,
    groupByCompany,
    countByCompany,
  }
}

export type JobRepository = ReturnType<typeof createJobRepository>
