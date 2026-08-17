import type {
  Job,
  JobSource,
  JsonField,
  JsonRecord,
  NycBorough,
  ParsedJson,
  RoleFamily,
  Salary,
  WorkplaceType,
} from '../types'
import type { BoardProvider, BoardSnapshot } from './types'

export function isRecord(value: JsonField): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function expectRecord(value: JsonField, context: string): JsonRecord {
  if (!isRecord(value)) throw new Error(`${context} must be an object`)
  return value
}

export function expectArray(value: JsonField, context: string): ParsedJson[] {
  if (!Array.isArray(value)) throw new Error(`${context} must be an array`)
  return value
}

export function isNonEmptyString(value: JsonField): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

export function expectString(value: JsonField, context: string): string {
  if (!isNonEmptyString(value)) throw new Error(`${context} must be a non-empty string`)
  return value
}

export function expectOptionalString(value: JsonField, context: string): string | undefined {
  if (value === undefined || value === null) return undefined
  return expectString(value, context)
}

export function expectStringId(value: JsonField, context: string): string {
  return expectString(value, context)
}

function isNonNegativeSafeInteger(value: JsonField): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function expectNumericId(value: JsonField, context: string): string {
  if (!isNonNegativeSafeInteger(value)) {
    throw new Error(`${context} must be a non-negative safe integer`)
  }
  return String(value)
}

function isBoolean(value: JsonField): value is boolean {
  return typeof value === 'boolean'
}

export function expectBoolean(value: JsonField, context: string): boolean {
  if (!isBoolean(value)) throw new Error(`${context} must be a boolean`)
  return value
}

const ZONED_ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/

export function isValidTimestamp(value: JsonField): value is string {
  if (typeof value !== 'string') return false

  const match = ZONED_ISO_TIMESTAMP_PATTERN.exec(value)
  if (match === null) return false

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  const offsetHour = match[7] === undefined ? 0 : Number(match[7])
  const offsetMinute = match[8] === undefined ? 0 : Number(match[8])

  if (
    month < 1 ||
    month > 12 ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 14 ||
    offsetMinute > 59 ||
    (offsetHour === 14 && offsetMinute !== 0)
  ) {
    return false
  }

  const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth =
    month === 2 ? (isLeapYear ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31

  return day >= 1 && day <= daysInMonth && Number.isFinite(Date.parse(value))
}

export function expectOptionalTimestamp(value: JsonField, context: string): string | undefined {
  if (value === undefined || value === null) return undefined
  if (!isValidTimestamp(value)) throw new Error(`${context} must be a valid timestamp`)
  return value
}

export function isFullIsoTimestamp(value: JsonField): value is string {
  if (!isNonEmptyString(value)) return false

  try {
    return new Date(value).toISOString() === value
  } catch {
    return false
  }
}

export function expectFullIsoTimestamp(value: JsonField, context: string): string {
  if (!isFullIsoTimestamp(value)) {
    throw new Error(`${context} must be a full UTC ISO timestamp`)
  }
  return value
}

export function dateOnlyFromIso(value: JsonField, context: string): string {
  return expectFullIsoTimestamp(value, context).slice(0, 10)
}

export function isHttpsUrl(value: JsonField): value is string {
  if (typeof value !== 'string' || value.trim() !== value || !value.startsWith('https://')) {
    return false
  }

  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      url.href === value
    )
  } catch {
    return false
  }
}

export function expectHttpsUrl(value: JsonField, context: string): string {
  if (!isHttpsUrl(value)) throw new Error(`${context} must be an HTTPS URL`)
  return value
}

export function expectCanonicalJobUrl(
  value: JsonField,
  context: string,
  companyDomain: string,
  providerHosts: readonly string[],
): string {
  const normalized = expectHttpsUrl(value, context)
  const hostname = new URL(normalized).hostname.toLowerCase()
  const employerDomain = expectString(companyDomain, 'Company domain').toLowerCase()
  const employerOwned = hostname === employerDomain || hostname.endsWith(`.${employerDomain}`)
  if (!employerOwned && !providerHosts.includes(hostname)) {
    throw new Error(`${context} must use the company or provider host`)
  }
  return normalized
}

export function isJobSource(value: JsonField): value is JobSource {
  return value === 'greenhouse' || value === 'ashby' || value === 'lever' || value === 'company'
}

export function isBoardProvider(value: JsonField): value is BoardProvider {
  return value === 'greenhouse' || value === 'ashby' || value === 'lever'
}

export function isWorkplaceType(value: JsonField): value is WorkplaceType {
  return value === 'onsite' || value === 'hybrid' || value === 'remote' || value === 'unknown'
}

export function isNycBorough(value: JsonField): value is NycBorough {
  return (
    value === 'manhattan' ||
    value === 'brooklyn' ||
    value === 'queens' ||
    value === 'bronx' ||
    value === 'staten-island'
  )
}

export function isRoleFamily(value: JsonField): value is RoleFamily {
  return (
    value === 'engineering' ||
    value === 'data-ai' ||
    value === 'infrastructure-sre-devops' ||
    value === 'security' ||
    value === 'it-qa' ||
    value === 'product' ||
    value === 'product-ux-design' ||
    value === 'solutions-architecture-engineering' ||
    value === 'technical-support'
  )
}

function hasOptionalLocationDecision(record: JsonRecord): boolean {
  const keys = ['borough', 'locationRuleId', 'locationRuleVersion'] as const
  const present = keys.filter((key) => key in record)
  if (present.length === 0) return true
  return (
    present.length === keys.length &&
    isNycBorough(record.borough) &&
    isNonEmptyString(record.locationRuleId) &&
    isNonEmptyString(record.locationRuleVersion)
  )
}

function hasOptionalRoleDecision(record: JsonRecord): boolean {
  const keys = ['roleFamily', 'roleRuleId', 'roleRuleVersion'] as const
  const present = keys.filter((key) => key in record)
  if (present.length === 0) return true
  return (
    present.length === keys.length &&
    isRoleFamily(record.roleFamily) &&
    isNonEmptyString(record.roleRuleId) &&
    isNonEmptyString(record.roleRuleVersion)
  )
}

function isDateOnly(value: JsonField): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false

  try {
    return new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  } catch {
    return false
  }
}

function hasOptionalString(record: JsonRecord, key: string): boolean {
  return !(key in record) || isNonEmptyString(record[key])
}

function hasOnlyKeys(record: JsonRecord, allowedKeys: readonly string[]): boolean {
  return Object.keys(record).every((key) => allowedKeys.includes(key))
}

function isSalary(value: JsonField): value is Salary {
  if (!isRecord(value) || !hasOnlyKeys(value, ['min', 'max', 'currency', 'interval'])) {
    return false
  }
  return (
    typeof value.min === 'number' &&
    Number.isFinite(value.min) &&
    typeof value.max === 'number' &&
    Number.isFinite(value.max) &&
    value.currency === 'USD' &&
    value.interval === 'year'
  )
}

export function isJob(value: JsonField): value is Job {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      'id',
      'companyId',
      'title',
      'locationLabel',
      'team',
      'department',
      'workplaceType',
      'salary',
      'source',
      'sourceUrl',
      'publishedAt',
      'capturedAt',
      'borough',
      'locationRuleId',
      'locationRuleVersion',
      'roleFamily',
      'roleRuleId',
      'roleRuleVersion',
    ])
  ) {
    return false
  }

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
    isWorkplaceType(value.workplaceType) &&
    hasOptionalLocationDecision(value) &&
    hasOptionalRoleDecision(value)
  )
}

export function isBoardSnapshot(value: JsonField): value is BoardSnapshot {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, ['cacheKey', 'companyId', 'provider', 'fetchedAt', 'jobs']) ||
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
  const jobIds = new Set<string>()
  for (const job of jobs) {
    if (
      !isJob(job) ||
      jobIds.has(job.id) ||
      !job.id.startsWith(`${cacheKey}:`) ||
      job.id.length <= cacheKey.length + 1 ||
      job.companyId !== companyId ||
      job.source !== provider ||
      job.capturedAt !== capturedAt
    ) {
      return false
    }
    jobIds.add(job.id)
  }

  return true
}

export function assertBoardSnapshot(value: JsonField): BoardSnapshot {
  if (!isBoardSnapshot(value)) throw new Error('Invalid normalized board snapshot')
  return value
}

export function throwSanitizedJsonError(cause: unknown, message: string): never {
  if (cause instanceof Error && cause.name === 'AbortError') throw cause
  throw new Error(message)
}
