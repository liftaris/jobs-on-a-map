import type { Job, JobSource, Salary, WorkplaceType } from '../types'
import type { BoardProvider, BoardSnapshot } from './types'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function expectRecord(value: unknown, context: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${context} must be an object`)
  return value
}

export function expectArray(value: unknown, context: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${context} must be an array`)
  return value
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

export function expectString(value: unknown, context: string): string {
  if (!isNonEmptyString(value)) throw new Error(`${context} must be a non-empty string`)
  return value
}

export function expectOptionalString(value: unknown, context: string): string | undefined {
  if (value === undefined || value === null) return undefined
  return expectString(value, context)
}

export function expectStringId(value: unknown, context: string): string {
  return expectString(value, context)
}

export function expectNumericId(value: unknown, context: string): string {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${context} must be a non-negative safe integer`)
  }
  return String(value)
}

export function expectBoolean(value: unknown, context: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${context} must be a boolean`)
  return value
}

export function isValidTimestamp(value: unknown): value is string {
  return isNonEmptyString(value) && Number.isFinite(Date.parse(value))
}

export function expectOptionalTimestamp(value: unknown, context: string): string | undefined {
  if (value === undefined || value === null) return undefined
  if (!isValidTimestamp(value)) throw new Error(`${context} must be a valid timestamp`)
  return value
}

export function isFullIsoTimestamp(value: unknown): value is string {
  if (!isNonEmptyString(value)) return false

  try {
    return new Date(value).toISOString() === value
  } catch {
    return false
  }
}

export function expectFullIsoTimestamp(value: unknown, context: string): string {
  if (!isFullIsoTimestamp(value)) {
    throw new Error(`${context} must be a full UTC ISO timestamp`)
  }
  return value
}

export function dateOnlyFromIso(value: unknown, context: string): string {
  return expectFullIsoTimestamp(value, context).slice(0, 10)
}

export function isHttpsUrl(value: unknown): value is string {
  if (!isNonEmptyString(value) || value.trim() !== value) return false

  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

export function expectHttpsUrl(value: unknown, context: string): string {
  if (!isHttpsUrl(value)) throw new Error(`${context} must be an HTTPS URL`)
  return value
}

function isJobSource(value: unknown): value is JobSource {
  return value === 'greenhouse' || value === 'ashby' || value === 'lever' || value === 'company'
}

function isBoardProvider(value: unknown): value is BoardProvider {
  return value === 'greenhouse' || value === 'ashby' || value === 'lever'
}

function isWorkplaceType(value: unknown): value is WorkplaceType {
  return value === 'onsite' || value === 'hybrid' || value === 'remote' || value === 'unknown'
}

function isDateOnly(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false

  try {
    return new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  } catch {
    return false
  }
}

function hasOptionalString(record: Record<string, unknown>, key: string): boolean {
  return !(key in record) || isNonEmptyString(record[key])
}

function isSalary(value: unknown): value is Salary {
  if (!isRecord(value)) return false
  return (
    typeof value.min === 'number' &&
    Number.isFinite(value.min) &&
    typeof value.max === 'number' &&
    Number.isFinite(value.max) &&
    value.currency === 'USD' &&
    value.interval === 'year'
  )
}

export function isJob(value: unknown): value is Job {
  if (!isRecord(value)) return false

  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.companyId) &&
    isNonEmptyString(value.title) &&
    isNonEmptyString(value.locationLabel) &&
    hasOptionalString(value, 'team') &&
    hasOptionalString(value, 'department') &&
    (!('salary' in value) || isSalary(value.salary)) &&
    isJobSource(value.source) &&
    isHttpsUrl(value.sourceUrl) &&
    (!('publishedAt' in value) || isValidTimestamp(value.publishedAt)) &&
    isDateOnly(value.capturedAt) &&
    isWorkplaceType(value.workplaceType)
  )
}

export function isBoardSnapshot(value: unknown): value is BoardSnapshot {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.cacheKey) ||
    !isNonEmptyString(value.companyId) ||
    !isBoardProvider(value.provider) ||
    !isFullIsoTimestamp(value.fetchedAt) ||
    !Array.isArray(value.jobs)
  ) {
    return false
  }

  const cacheKey = value.cacheKey
  const companyId = value.companyId
  const provider = value.provider
  const fetchedAt = value.fetchedAt
  const jobs = value.jobs
  const boardIdentifier = cacheKey.slice(provider.length + 1)
  if (!cacheKey.startsWith(`${provider}:`) || !isNonEmptyString(boardIdentifier)) {
    return false
  }

  const capturedAt = fetchedAt.slice(0, 10)
  return jobs.every(
    (job) =>
      isJob(job) &&
      job.id.startsWith(`${cacheKey}:`) &&
      job.id.length > cacheKey.length + 1 &&
      job.companyId === companyId &&
      job.source === provider &&
      job.capturedAt === capturedAt,
  )
}

export function assertBoardSnapshot(value: unknown): BoardSnapshot {
  if (!isBoardSnapshot(value)) throw new Error('Invalid normalized board snapshot')
  return value
}
