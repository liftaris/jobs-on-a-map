import snapshot from './snapshot.json'
import type { Company, Dataset, Job, JobSource, WorkplaceType } from './types'

const JOB_SOURCES = new Set<JobSource>(['greenhouse', 'ashby', 'lever', 'company'])
const WORKPLACE_TYPES = new Set<WorkplaceType>(['onsite', 'hybrid', 'remote', 'unknown'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isValidCompany(value: unknown): value is Company {
  if (!isRecord(value) || !isRecord(value.office)) return false

  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.name) &&
    isNonEmptyString(value.domain) &&
    isNonEmptyString(value.logoPath) &&
    isNonEmptyString(value.office.label) &&
    isNonEmptyString(value.office.address) &&
    typeof value.office.latitude === 'number' &&
    Number.isFinite(value.office.latitude) &&
    value.office.latitude >= 40.68 &&
    value.office.latitude <= 40.88 &&
    typeof value.office.longitude === 'number' &&
    Number.isFinite(value.office.longitude) &&
    value.office.longitude >= -74.04 &&
    value.office.longitude <= -73.9
  )
}

function isValidJob(value: unknown): value is Job {
  if (!isRecord(value)) return false

  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.companyId) &&
    isNonEmptyString(value.title) &&
    isNonEmptyString(value.locationLabel) &&
    isNonEmptyString(value.sourceUrl) &&
    value.sourceUrl.startsWith('https://') &&
    isNonEmptyString(value.capturedAt) &&
    typeof value.source === 'string' &&
    JOB_SOURCES.has(value.source as JobSource) &&
    typeof value.workplaceType === 'string' &&
    WORKPLACE_TYPES.has(value.workplaceType as WorkplaceType)
  )
}

export function validateDataset(value: unknown): string[] {
  const issues: string[] = []
  if (!isRecord(value)) return ['Dataset must be an object.']
  if (!isNonEmptyString(value.capturedAt)) issues.push('Dataset capture date is missing.')
  if (!Array.isArray(value.companies)) return [...issues, 'Companies must be an array.']
  if (!Array.isArray(value.jobs)) return [...issues, 'Jobs must be an array.']

  const companies = value.companies
  const jobs = value.jobs
  if (companies.length < 20) issues.push('Dataset must contain at least 20 companies.')
  if (jobs.length < 100) issues.push('Dataset must contain at least 100 jobs.')

  const companyIds = new Set<string>()
  for (const company of companies) {
    if (!isValidCompany(company)) {
      issues.push('A company record is invalid.')
      continue
    }
    if (companyIds.has(company.id)) issues.push(`Duplicate company id: ${company.id}`)
    companyIds.add(company.id)
  }

  const jobIds = new Set<string>()
  for (const job of jobs) {
    if (!isValidJob(job)) {
      issues.push('A job record is invalid.')
      continue
    }
    if (jobIds.has(job.id)) issues.push(`Duplicate job id: ${job.id}`)
    if (!companyIds.has(job.companyId)) issues.push(`Unknown company id: ${job.companyId}`)
    jobIds.add(job.id)
  }

  for (const companyId of companyIds) {
    if (!jobs.some((job) => isRecord(job) && job.companyId === companyId)) {
      issues.push(`Company has no jobs: ${companyId}`)
    }
  }

  return issues
}

export function assertDataset(value: unknown): Dataset {
  const issues = validateDataset(value)
  if (issues.length > 0) {
    throw new Error(`Invalid job snapshot:\n${issues.join('\n')}`)
  }
  return value as Dataset
}

export const dataset = assertDataset(snapshot)
