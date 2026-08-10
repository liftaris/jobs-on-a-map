import type { Company, CompanyWithJobs, Dataset, Job } from './types'

const DIACRITIC_PATTERN = /\p{Diacritic}/gu
const WHITESPACE_PATTERN = /\s+/g

export type SearchCriteria = {
  query: string
}

export function normalizeQuery(value: string): string {
  return value
    .normalize('NFKD')
    .replace(DIACRITIC_PATTERN, '')
    .trim()
    .replace(WHITESPACE_PATTERN, ' ')
    .toLocaleLowerCase('en-US')
}

export function createJobRepository(dataset: Dataset) {
  const companyById = new Map(dataset.companies.map((company) => [company.id, company]))
  const companyOrder = new Map(dataset.companies.map((company, index) => [company.id, index]))
  const searchIndex = dataset.jobs.map((job) => ({
    job,
    normalizedHaystack: normalizeQuery(
      `${job.title} ${companyById.get(job.companyId)?.name ?? ''}`,
    ),
  }))

  function getCompany(companyId: string): Company | undefined {
    return companyById.get(companyId)
  }

  function search({ query }: SearchCriteria): Job[] {
    const normalized = normalizeQuery(query)
    const queryTokens = normalized ? normalized.split(' ') : []
    const results: Job[] = []

    for (const { job, normalizedHaystack } of searchIndex) {
      if (
        queryTokens.length === 0 ||
        queryTokens.every((token) => normalizedHaystack.includes(token))
      ) {
        results.push(job)
      }
    }
    return results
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
