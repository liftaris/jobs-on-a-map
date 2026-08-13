import {
  isFullIsoTimestamp,
  isHttpsUrl,
  isNonEmptyString,
  isRecord,
  isValidTimestamp,
} from '../job-boards/validation'
import type {
  JobSource,
  NycBorough,
  RoleFamily,
  WorkplaceType,
} from '../types'
import {
  FEED_SCHEMA_VERSION,
  type BoardProvider,
  type CompanyEnvelope,
  type FeedCompletion,
  type FeedContinuation,
  type FeedErrorRecord,
  type FeedHeader,
  type FeedRecord,
  type FeedTerminalRecord,
  type ValidatedFeedStream,
} from './protocol'

const BOROUGHS = new Set<NycBorough>([
  'manhattan',
  'brooklyn',
  'queens',
  'bronx',
  'staten-island',
])
const ROLE_FAMILIES = new Set<RoleFamily>([
  'engineering',
  'data-ai',
  'infrastructure-sre-devops',
  'security',
  'it-qa',
  'product',
  'product-ux-design',
  'solutions-architecture-engineering',
  'technical-support',
])
const WORKPLACE_TYPES = new Set<WorkplaceType>(['onsite', 'hybrid', 'remote', 'unknown'])
const JOB_SOURCES = new Set<JobSource>(['greenhouse', 'ashby', 'lever', 'company'])
const BOARD_PROVIDERS = new Set<BoardProvider>(['greenhouse', 'ashby', 'lever'])

function fail(path: string, message: string): never {
  throw new Error(`${path} ${message}`)
}

function expectRecord(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(path, 'must be an object')
  return value
}

function expectOnlyKeys(
  record: Record<string, unknown>,
  allowedKeys: readonly string[],
  path: string,
): void {
  const undeclaredKey = Object.keys(record).find((key) => !allowedKeys.includes(key))
  if (undeclaredKey !== undefined) fail(path, `has undeclared key "${undeclaredKey}"`)
}

function expectString(value: unknown, path: string): string {
  if (!isNonEmptyString(value) || value.trim() !== value) fail(path, 'must be a non-empty string')
  return value
}

function expectDateOnly(value: unknown, path: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail(path, 'must be a valid date in YYYY-MM-DD form')
  }
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    fail(path, 'must be a valid date in YYYY-MM-DD form')
  }
  return value
}

function expectPublicationDate(value: unknown, path: string): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return expectDateOnly(value, path)
  }
  if (!isValidTimestamp(value)) fail(path, 'must be a valid date or timezone-aware timestamp')
  return value
}

function expectFullTimestamp(value: unknown, path: string): string {
  if (!isFullIsoTimestamp(value)) fail(path, 'must be a full UTC ISO timestamp')
  return value
}

function expectHttpsUrl(value: unknown, path: string): string {
  if (!isHttpsUrl(value)) fail(path, 'must be a canonical HTTPS URL without credentials')
  return value
}

function expectPositiveInteger(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    fail(path, 'must be a positive safe integer')
  }
  return value
}

function expectCount(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    fail(path, 'must be a non-negative safe integer')
  }
  return value
}

function expectDomain(value: unknown, path: string): string {
  const domain = expectString(value, path)
  if (domain !== domain.toLowerCase() || domain.includes('/') || !domain.includes('.')) {
    fail(path, 'must be a normalized hostname')
  }
  try {
    const url = new URL(`https://${domain}/`)
    if (url.hostname !== domain || url.port !== '') fail(path, 'must be a normalized hostname')
  } catch {
    fail(path, 'must be a normalized hostname')
  }
  return domain
}

function expectLogoPath(value: unknown, path: string): string {
  const logoPath = expectString(value, path)
  if (!/^\/logos\/[a-z0-9][a-z0-9._/-]*$/i.test(logoPath) || logoPath.includes('..')) {
    fail(path, 'must be a local path under /logos/')
  }
  return logoPath
}

function expectOfficePlaceId(value: unknown, path: string): string {
  const officePlaceId = expectString(value, path)
  if (officePlaceId.length > 255) fail(path, 'must be at most 255 characters')
  return officePlaceId
}

function expectCoordinate(
  value: unknown,
  path: string,
  minimum: number,
  maximum: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    fail(path, `must be a finite number from ${minimum} to ${maximum}`)
  }
  return value
}

function validateCompany(value: unknown, path: string): string {
  const company = expectRecord(value, path)
  expectOnlyKeys(company, ['id', 'name', 'domain', 'logoPath', 'officePlaceId', 'location'], path)
  const companyId = expectString(company.id, `${path}.id`)
  expectString(company.name, `${path}.name`)
  if ('domain' in company) expectDomain(company.domain, `${path}.domain`)
  if ('logoPath' in company) expectLogoPath(company.logoPath, `${path}.logoPath`)
  if ('officePlaceId' in company) {
    expectOfficePlaceId(company.officePlaceId, `${path}.officePlaceId`)
  }

  const locationPath = `${path}.location`
  const location = expectRecord(company.location, locationPath)
  if (location.state === 'unanchored') {
    expectOnlyKeys(location, ['state'], locationPath)
    if ('officePlaceId' in company) {
      fail(`${path}.officePlaceId`, 'must be omitted for an unanchored location')
    }
    return companyId
  }
  if (location.state !== 'anchored') {
    fail(`${locationPath}.state`, 'must be anchored or unanchored')
  }
  expectOnlyKeys(location, ['state', 'office'], locationPath)

  const officePath = `${locationPath}.office`
  const office = expectRecord(location.office, officePath)
  expectOnlyKeys(
    office,
    ['kind', 'confidence', 'label', 'address', 'borough', 'latitude', 'longitude', 'evidenceDate'],
    officePath,
  )
  if (!['exact', 'borough-centroid', 'city-centroid'].includes(String(office.kind))) {
    fail(`${officePath}.kind`, 'must be a supported anchor kind')
  }
  if (!['verified', 'corroborated', 'likely', 'borough', 'city'].includes(String(office.confidence))) {
    fail(`${officePath}.confidence`, 'must be a supported anchor confidence')
  }
  expectString(office.label, `${officePath}.label`)
  if (office.kind === 'exact') {
    if ('officePlaceId' in company) {
      fail(`${path}.officePlaceId`, 'must be omitted for an exact office')
    }
    expectString(office.address, `${officePath}.address`)
    if (!['verified', 'corroborated', 'likely'].includes(String(office.confidence))) {
      fail(`${officePath}.confidence`, 'is incompatible with an exact anchor')
    }
    if (typeof office.borough !== 'string' || !BOROUGHS.has(office.borough as NycBorough)) {
      fail(`${officePath}.borough`, 'must be a supported NYC borough')
    }
  } else {
    if (office.address !== null) fail(`${officePath}.address`, 'must be null for a centroid')
    if (office.kind === 'borough-centroid') {
      if (office.confidence !== 'borough') fail(`${officePath}.confidence`, 'must be borough')
      if (typeof office.borough !== 'string' || !BOROUGHS.has(office.borough as NycBorough)) {
        fail(`${officePath}.borough`, 'must be a supported NYC borough')
      }
    } else {
      if (office.confidence !== 'city') fail(`${officePath}.confidence`, 'must be city')
      if (office.borough !== null) fail(`${officePath}.borough`, 'must be null')
    }
  }
  expectCoordinate(office.latitude, `${officePath}.latitude`, -90, 90)
  expectCoordinate(office.longitude, `${officePath}.longitude`, -180, 180)
  expectDateOnly(office.evidenceDate, `${officePath}.evidenceDate`)
  return companyId
}

function validatePublishedJob(value: unknown, path: string): { id: string; companyId: string } {
  const job = expectRecord(value, path)
  expectOnlyKeys(
    job,
    [
      'id',
      'companyId',
      'title',
      'locationLabel',
      'team',
      'department',
      'workplaceType',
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
    ],
    path,
  )

  const id = expectString(job.id, `${path}.id`)
  const companyId = expectString(job.companyId, `${path}.companyId`)
  expectString(job.title, `${path}.title`)
  expectString(job.locationLabel, `${path}.locationLabel`)
  if ('team' in job) expectString(job.team, `${path}.team`)
  if ('department' in job) expectString(job.department, `${path}.department`)
  if (typeof job.workplaceType !== 'string' || !WORKPLACE_TYPES.has(job.workplaceType as WorkplaceType)) {
    fail(`${path}.workplaceType`, 'must be a supported workplace type')
  }

  if (typeof job.source !== 'string' || !JOB_SOURCES.has(job.source as JobSource)) {
    fail(`${path}.source`, 'must be a supported job source')
  }
  expectHttpsUrl(job.sourceUrl, `${path}.sourceUrl`)
  if ('publishedAt' in job) expectPublicationDate(job.publishedAt, `${path}.publishedAt`)
  expectDateOnly(job.capturedAt, `${path}.capturedAt`)
  if (typeof job.borough !== 'string' || !BOROUGHS.has(job.borough as NycBorough)) {
    fail(`${path}.borough`, 'must be a supported NYC borough')
  }
  expectString(job.locationRuleId, `${path}.locationRuleId`)
  expectString(job.locationRuleVersion, `${path}.locationRuleVersion`)
  if (typeof job.roleFamily !== 'string' || !ROLE_FAMILIES.has(job.roleFamily as RoleFamily)) {
    fail(`${path}.roleFamily`, 'must be a supported role family')
  }
  expectString(job.roleRuleId, `${path}.roleRuleId`)
  expectString(job.roleRuleVersion, `${path}.roleRuleVersion`)
  return { id, companyId }
}

function expectSchemaVersion(value: unknown, path: string): void {
  if (value !== FEED_SCHEMA_VERSION) fail(path, `must be exactly ${FEED_SCHEMA_VERSION}`)
}

function validateHeader(record: Record<string, unknown>): void {
  expectOnlyKeys(record, ['type', 'schemaVersion', 'runId', 'generatedAt', 'status'], 'feed')
  expectSchemaVersion(record.schemaVersion, 'feed.schemaVersion')
  expectString(record.runId, 'feed.runId')
  expectFullTimestamp(record.generatedAt, 'feed.generatedAt')
  if (record.status !== 'complete' && record.status !== 'partial') {
    fail('feed.status', 'must be complete or partial')
  }
}

function validateCompanyEnvelope(record: Record<string, unknown>): void {
  expectOnlyKeys(
    record,
    ['type', 'schemaVersion', 'sequence', 'company', 'jobs', 'markerJobCount', 'source'],
    'company record',
  )
  expectSchemaVersion(record.schemaVersion, 'company record.schemaVersion')
  expectPositiveInteger(record.sequence, 'company record.sequence')
  const companyId = validateCompany(record.company, 'company record.company')
  if (!Array.isArray(record.jobs)) fail('company record.jobs', 'must be an array')
  const jobIds = new Set<string>()
  for (const [index, jobValue] of record.jobs.entries()) {
    const jobPath = `company record.jobs[${index}]`
    const job = validatePublishedJob(jobValue, jobPath)
    if (job.companyId !== companyId) {
      fail(`${jobPath}.companyId`, `does not match envelope company "${companyId}"`)
    }
    if (jobIds.has(job.id)) fail(`${jobPath}.id`, `has duplicate job id "${job.id}"`)
    jobIds.add(job.id)
  }
  const markerJobCount = expectCount(record.markerJobCount, 'company record.markerJobCount')
  if (markerJobCount !== record.jobs.length) {
    fail(
      'company record.markerJobCount',
      `has marker job count ${markerJobCount} but jobs contains ${record.jobs.length}`,
    )
  }

  const source = expectRecord(record.source, 'company record.source')
  expectOnlyKeys(source, ['provider', 'boardId', 'lastGoodAt', 'state'], 'company record.source')
  if (typeof source.provider !== 'string' || !BOARD_PROVIDERS.has(source.provider as BoardProvider)) {
    fail('company record.source.provider', 'must be a supported board provider')
  }
  expectString(source.boardId, 'company record.source.boardId')
  expectFullTimestamp(source.lastGoodAt, 'company record.source.lastGoodAt')
  if (source.state !== 'fresh' && source.state !== 'retained') {
    fail('company record.source.state', 'must be fresh or retained')
  }
}

function validateErrorRecord(record: Record<string, unknown>): void {
  expectOnlyKeys(
    record,
    ['type', 'schemaVersion', 'sequence', 'companyId', 'source', 'error'],
    'error record',
  )
  expectSchemaVersion(record.schemaVersion, 'error record.schemaVersion')
  expectPositiveInteger(record.sequence, 'error record.sequence')
  expectString(record.companyId, 'error record.companyId')

  const source = expectRecord(record.source, 'error record.source')
  expectOnlyKeys(source, ['provider', 'boardId'], 'error record.source')
  if (typeof source.provider !== 'string' || !BOARD_PROVIDERS.has(source.provider as BoardProvider)) {
    fail('error record.source.provider', 'must be a supported board provider')
  }
  expectString(source.boardId, 'error record.source.boardId')

  const error = expectRecord(record.error, 'error record.error')
  expectOnlyKeys(error, ['code', 'message'], 'error record.error')
  const code = expectString(error.code, 'error record.error.code')
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(code) || code.length > 64) {
    fail('error record.error.code', 'must be a short lowercase kebab-case code')
  }
  const message = expectString(error.message, 'error record.error.message')
  if (message.length > 300 || /https?:\/\//i.test(message)) {
    fail('error record.error.message', 'must be sanitized and contain no URL')
  }
}

function validateContinuation(record: Record<string, unknown>): void {
  expectOnlyKeys(
    record,
    ['type', 'schemaVersion', 'runId', 'afterSequence'],
    'continuation record',
  )
  expectSchemaVersion(record.schemaVersion, 'continuation record.schemaVersion')
  expectString(record.runId, 'continuation record.runId')
  expectCount(record.afterSequence, 'continuation record.afterSequence')
}

function validateCompletion(record: Record<string, unknown>): void {
  expectOnlyKeys(
    record,
    ['type', 'schemaVersion', 'runId', 'companyCount', 'errorCount'],
    'completion record',
  )
  expectSchemaVersion(record.schemaVersion, 'completion record.schemaVersion')
  expectString(record.runId, 'completion record.runId')
  expectCount(record.companyCount, 'completion record.companyCount')
  expectCount(record.errorCount, 'completion record.errorCount')
}

export function parseFeedRecord(value: unknown): FeedRecord {
  const record = expectRecord(value, 'feed record')
  switch (record.type) {
    case 'feed':
      validateHeader(record)
      break
    case 'company':
      validateCompanyEnvelope(record)
      break
    case 'error':
      validateErrorRecord(record)
      break
    case 'continuation':
      validateContinuation(record)
      break
    case 'completion':
      validateCompletion(record)
      break
    default:
      fail('feed record.type', 'must be a known record type')
  }
  return value as FeedRecord
}

export function assertFeedRecord(value: unknown): FeedRecord {
  return parseFeedRecord(value)
}

export class FeedStreamAccumulator {
  private header: FeedHeader | undefined
  private terminal: FeedTerminalRecord | undefined
  private readonly companies: CompanyEnvelope[] = []
  private readonly errors: FeedErrorRecord[] = []
  private readonly sequences = new Set<number>()
  private readonly companyIds = new Set<string>()
  private readonly jobIds = new Set<string>()
  private maximumSequence = 0

  accept(value: unknown): FeedRecord {
    if (this.terminal !== undefined) fail('feed stream', 'cannot contain records after its terminal record')
    const record = parseFeedRecord(value)

    if (this.header === undefined) {
      if (record.type !== 'feed') fail('feed stream', 'must start with a feed header')
      this.header = record
      return record
    }

    switch (record.type) {
      case 'feed':
        fail('feed stream', 'must contain exactly one feed header')
      case 'company':
        this.acceptCompany(record)
        break
      case 'error':
        this.acceptError(record)
        break
      case 'continuation':
        this.acceptContinuation(record)
        break
      case 'completion':
        this.acceptCompletion(record)
        break
    }
    return record
  }

  finish(): ValidatedFeedStream {
    if (this.header === undefined) fail('feed stream', 'must contain a feed header')
    if (this.terminal === undefined) fail('feed stream', 'must end with continuation or completion')
    return {
      header: this.header,
      companies: [...this.companies],
      errors: [...this.errors],
      terminal: this.terminal,
    }
  }

  private acceptIdentity(sequence: number, companyId: string, path: string): void {
    if (this.companyIds.has(companyId)) fail(path, `has duplicate company id "${companyId}"`)
    if (this.sequences.has(sequence)) fail(path, `has duplicate sequence ${sequence}`)
    this.companyIds.add(companyId)
    this.sequences.add(sequence)
    this.maximumSequence = Math.max(this.maximumSequence, sequence)
  }

  private acceptCompany(record: CompanyEnvelope): void {
    this.acceptIdentity(record.sequence, record.company.id, 'company record')
    for (const [index, job] of record.jobs.entries()) {
      if (this.jobIds.has(job.id)) {
        fail(`company record.jobs[${index}].id`, `has duplicate job id "${job.id}"`)
      }
      this.jobIds.add(job.id)
    }
    this.companies.push(record)
  }

  private acceptError(record: FeedErrorRecord): void {
    this.acceptIdentity(record.sequence, record.companyId, 'error record')
    this.errors.push(record)
  }

  private acceptContinuation(record: FeedContinuation): void {
    if (record.runId !== this.header?.runId) fail('continuation record.runId', 'does not match header run id')
    if (record.afterSequence < this.maximumSequence) {
      fail('continuation record.afterSequence', 'must not precede an emitted sequence')
    }
    if (this.header.status !== 'partial') {
      fail('continuation record', 'requires a partial feed header')
    }
    this.terminal = record
  }

  private acceptCompletion(record: FeedCompletion): void {
    if (record.runId !== this.header?.runId) fail('completion record.runId', 'does not match header run id')
    if (record.companyCount !== this.companies.length) {
      fail(
        'completion record.companyCount',
        `has company count ${record.companyCount} but stream contains ${this.companies.length}`,
      )
    }
    if (record.errorCount !== this.errors.length) {
      fail(
        'completion record.errorCount',
        `has error count ${record.errorCount} but stream contains ${this.errors.length}`,
      )
    }
    this.terminal = record
  }
}

export function createFeedStreamAccumulator(): FeedStreamAccumulator {
  return new FeedStreamAccumulator()
}

export function parseFeedStream(values: Iterable<unknown>): ValidatedFeedStream {
  const accumulator = createFeedStreamAccumulator()
  for (const value of values) accumulator.accept(value)
  return accumulator.finish()
}

export function assertFeedStream(values: Iterable<unknown>): ValidatedFeedStream {
  return parseFeedStream(values)
}
