import type { BoardSnapshot } from '../../src/data/job-boards/types'
import { assertBoardSnapshot } from '../../src/data/job-boards/validation'
import type {
  CompanyOfficeAddress,
  CompanyOffice,
  Job,
  JobSource,
  NycBorough,
  RoleFamily,
  WorkplaceType,
} from '../../src/data/types'
import type {
  BoardRunClaim,
  BoardRunConsumerClaimOutcome,
  ClassifiedJob,
  ColdBoardProgress,
  ColdProgress,
  PublicationMetadata,
  PublicationState,
  PublishedCompanyData,
  PublishableJobRow,
  RefreshQueueOutboxRow,
  RefreshRun,
  RefreshRunDispatchClaim,
  RefreshRunSourceStatus,
  RefreshRunState,
  RefreshSource,
  SourceDriftCancellationResult,
  SanitizedBoardError,
  CompanySourceSnapshot,
} from './types'

const REFRESH_SOURCES = ['request', 'scheduled', 'bootstrap', 'test'] as const
const REFRESH_STATES = [
  'queued',
  'running',
  'finalizing',
  'completed',
  'partial',
  'failed',
] as const
const BOROUGHS = ['manhattan', 'brooklyn', 'queens', 'bronx', 'staten-island'] as const
const WORKPLACE_TYPES = ['onsite', 'hybrid', 'remote', 'unknown'] as const
const JOB_SOURCES = ['greenhouse', 'ashby', 'lever', 'company'] as const
const BOARD_PROVIDERS = ['greenhouse', 'ashby', 'lever'] as const
const ROLE_FAMILIES = [
  'engineering',
  'data-ai',
  'infrastructure-sre-devops',
  'security',
  'it-qa',
  'product',
  'product-ux-design',
  'solutions-architecture-engineering',
  'technical-support',
] as const
const TERMINAL_BOARD_STATES = ['succeeded', 'failed'] as const
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/
const SOURCE_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/
export const BOARD_RUN_LEASE_MS = 5 * 60 * 1_000
export const REFRESH_DISPATCH_LEASE_MS = 5 * 60 * 1_000
export const D1_JSON_CHUNK_SIZE = 100
const D1_MAX_BATCH_QUERIES = 50
const D1_MAX_JSON_PARAMETER_BYTES = 1_500_000

type D1Scalar = string | number | null
type D1Field = D1Scalar | undefined
type D1Row = Readonly<Record<string, D1Scalar>>

type RefreshRunStateRow = D1Row & {
  readonly state: string
}

type RefreshRunSourceStatusRow = RefreshRunStateRow & {
  readonly source_current: number
}

type RefreshRunRow = RefreshRunStateRow & {
  readonly id: string
  readonly source: string
  readonly expected_count: number
  readonly settled_count: number
  readonly successful_count: number
  readonly failed_count: number
  readonly created_at: string
  readonly started_at: string | null
  readonly completed_at: string | null
  readonly published_at: string | null
  readonly publication_key: string | null
  readonly publication_version: number | null
}

type PublicationStateRow = D1Row & {
  readonly current_kv_key: string | null
  readonly current_schema_version: number | null
  readonly current_run_id: string | null
  readonly generated_at: string | null
  readonly total_companies: number
  readonly total_jobs: number
  readonly content_generation: number
  readonly published_generation: number
}

type PublishableJobD1Row = D1Row & {
  readonly sequence: number
  readonly company_id: string
  readonly id: string
  readonly title: string
  readonly location_label: string
  readonly team: string | null
  readonly department: string | null
  readonly workplace_type: string
  readonly source: string
  readonly source_url: string
  readonly published_at: string | null
  readonly captured_at: string
  readonly borough: string
  readonly location_rule_id: string
  readonly location_rule_version: string
  readonly role_family: string
  readonly role_rule_id: string
  readonly role_rule_version: string
}

type PublishedCompanyRow = D1Row & {
  readonly sequence: number
  readonly company_id: string
  readonly company_name: string
  readonly company_domain: string
  readonly logo_path: string | null
  readonly anchor_kind: string | null
  readonly anchor_confidence_level: number | null
  readonly anchor_label: string | null
  readonly anchor_address: string | null
  readonly anchor_borough: string | null
  readonly anchor_latitude: number | null
  readonly anchor_longitude: number | null
  readonly anchor_reviewed_at: string | null
  readonly last_good_run_id: string
  readonly last_good_provider: string
  readonly last_good_board_id: string
  readonly last_good_fetched_at: string
}

type ColdBoardD1Row = D1Row & {
  readonly company_id: string
  readonly sequence: number
  readonly provider: string
  readonly board_id: string
  readonly state: string
  readonly fetched_at: string | null
  readonly job_count: number | null
  readonly error_code: string | null
  readonly error_message: string | null
}

type RefreshQueueOutboxD1Row = D1Row & {
  readonly company_id: string
  readonly sequence: number
  readonly provider: string
  readonly board_id: string
}

type BoardRunConsumerClaimRow = D1Row & {
  readonly board_state: string
  readonly lease_expires_at: string | null
  readonly provider: string
  readonly board_id: string
  readonly company_revision: number
  readonly source_revision: number
  readonly refresh_state: string
  readonly current_company_status: string | null
  readonly current_company_revision: number | null
  readonly current_source_status: string | null
  readonly current_source_revision: number | null
  readonly current_provider: string | null
  readonly current_board_id: string | null
}

function serializeD1Chunks<T>(
  values: readonly T[],
  statementsPerChunk: number,
  fixedStatementCount: number,
  label: string,
): string[] {
  const chunks: string[] = []
  for (let offset = 0; offset < values.length; offset += D1_JSON_CHUNK_SIZE) {
    const serialized = JSON.stringify(values.slice(offset, offset + D1_JSON_CHUNK_SIZE))
    if (new TextEncoder().encode(serialized).byteLength > D1_MAX_JSON_PARAMETER_BYTES) {
      throw new Error(`${label} chunk exceeds the D1 JSON parameter budget`)
    }
    chunks.push(serialized)
  }
  if (fixedStatementCount + chunks.length * statementsPerChunk > D1_MAX_BATCH_QUERIES) {
    throw new Error(`${label} exceeds the Workers Free D1 query budget for one transaction`)
  }
  return chunks
}

function field(row: D1Row, name: string): D1Field {
  return row[name]
}

function isStringField(value: D1Field): value is string {
  return typeof value === 'string'
}

function isFiniteNumberField(value: D1Field): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isIntegerField(value: D1Field): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

function stringField(row: D1Row, name: string): string {
  const value = field(row, name)
  if (!isStringField(value)) throw new Error(`Expected ${name} to be a string`)
  return value
}

function nullableStringField(row: D1Row, name: string): string | null {
  const value = field(row, name)
  if (value === null) return null
  if (!isStringField(value)) throw new Error(`Expected ${name} to be a string or null`)
  return value
}

function numberField(row: D1Row, name: string): number {
  const value = field(row, name)
  if (!isFiniteNumberField(value)) throw new Error(`Expected ${name} to be a finite number`)
  return value
}

function integerField(row: D1Row, name: string): number {
  const value = numberField(row, name)
  if (!Number.isInteger(value)) throw new Error(`Expected ${name} to be an integer`)
  return value
}

function nullableIntegerField(row: D1Row, name: string): number | null {
  const value = field(row, name)
  if (value === null) return null
  if (!isIntegerField(value)) throw new Error(`Expected ${name} to be an integer or null`)
  return value
}

function confidenceLevelField(row: D1Row, name: string): 1 | 2 | 3 {
  const value = integerField(row, name)
  if (value !== 1 && value !== 2 && value !== 3) {
    throw new Error(`Expected ${name} to be 1, 2, or 3`)
  }
  return value
}

function enumValue<T extends string>(
  row: D1Row,
  name: string,
  allowed: readonly T[],
): T {
  const value = stringField(row, name)
  for (const candidate of allowed) {
    if (value === candidate) return candidate
  }
  throw new Error(`Unexpected ${name}: ${value}`)
}

function mapRefreshRun(row: RefreshRunRow): RefreshRun {
  return {
    id: stringField(row, 'id'),
    source: enumValue<RefreshSource>(row, 'source', REFRESH_SOURCES),
    state: enumValue<RefreshRunState>(row, 'state', REFRESH_STATES),
    expectedCount: integerField(row, 'expected_count'),
    settledCount: integerField(row, 'settled_count'),
    successfulCount: integerField(row, 'successful_count'),
    failedCount: integerField(row, 'failed_count'),
    createdAt: stringField(row, 'created_at'),
    startedAt: nullableStringField(row, 'started_at'),
    completedAt: nullableStringField(row, 'completed_at'),
    publishedAt: nullableStringField(row, 'published_at'),
    publicationKey: nullableStringField(row, 'publication_key'),
    publicationVersion: nullableIntegerField(row, 'publication_version'),
  }
}

function mapPublicationState(row: PublicationStateRow): PublicationState {
  return {
    key: nullableStringField(row, 'current_kv_key'),
    schemaVersion: nullableIntegerField(row, 'current_schema_version'),
    runId: nullableStringField(row, 'current_run_id'),
    generatedAt: nullableStringField(row, 'generated_at'),
    totalCompanies: integerField(row, 'total_companies'),
    totalJobs: integerField(row, 'total_jobs'),
    contentGeneration: integerField(row, 'content_generation'),
    publishedGeneration: integerField(row, 'published_generation'),
  }
}

function mapPublishableJob(row: PublishableJobD1Row): PublishableJobRow {
  return {
    sequence: integerField(row, 'sequence'),
    companyId: stringField(row, 'company_id'),
    id: stringField(row, 'id'),
    title: stringField(row, 'title'),
    locationLabel: stringField(row, 'location_label'),
    team: nullableStringField(row, 'team'),
    department: nullableStringField(row, 'department'),
    workplaceType: enumValue<WorkplaceType>(row, 'workplace_type', WORKPLACE_TYPES),
    source: enumValue<JobSource>(row, 'source', JOB_SOURCES),
    sourceUrl: stringField(row, 'source_url'),
    publishedAt: nullableStringField(row, 'published_at'),
    capturedAt: stringField(row, 'captured_at'),
    borough: enumValue<NycBorough>(row, 'borough', BOROUGHS),
    locationRuleId: stringField(row, 'location_rule_id'),
    locationRuleVersion: stringField(row, 'location_rule_version'),
    roleFamily: enumValue<RoleFamily>(row, 'role_family', ROLE_FAMILIES),
    roleRuleId: stringField(row, 'role_rule_id'),
    roleRuleVersion: stringField(row, 'role_rule_version'),
  }
}

function mapCompanyOfficeAddress(row: PublishedCompanyRow): CompanyOfficeAddress {
  const base = {
    label: stringField(row, 'anchor_label'),
    confidenceLevel: confidenceLevelField(row, 'anchor_confidence_level'),
    evidenceDate: stringField(row, 'anchor_reviewed_at'),
  }
  if (stringField(row, 'anchor_kind') !== 'exact') {
    throw new Error('Only exact company anchors are publishable')
  }
  return {
    ...base,
    kind: 'exact',
    address: stringField(row, 'anchor_address'),
  }
}

function mapCompanyOffice(row: PublishedCompanyRow): CompanyOffice {
  return {
    ...mapCompanyOfficeAddress(row),
    borough: enumValue<NycBorough>(row, 'anchor_borough', BOROUGHS),
    latitude: numberField(row, 'anchor_latitude'),
    longitude: numberField(row, 'anchor_longitude'),
  }
}

function mapColdBoard(row: ColdBoardD1Row): ColdBoardProgress {
  return {
    companyId: stringField(row, 'company_id'),
    sequence: integerField(row, 'sequence'),
    provider: enumValue(row, 'provider', BOARD_PROVIDERS),
    boardId: stringField(row, 'board_id'),
    state: enumValue(row, 'state', TERMINAL_BOARD_STATES),
    fetchedAt: nullableStringField(row, 'fetched_at'),
    jobCount: nullableIntegerField(row, 'job_count'),
    errorCode: nullableStringField(row, 'error_code'),
    errorMessage: nullableStringField(row, 'error_message'),
  }
}

function mapRefreshQueueOutboxRow(row: RefreshQueueOutboxD1Row): RefreshQueueOutboxRow {
  return {
    companyId: stringField(row, 'company_id'),
    sequence: integerField(row, 'sequence'),
    provider: enumValue(row, 'provider', BOARD_PROVIDERS),
    boardId: stringField(row, 'board_id'),
  }
}

function assertText(value: string, name: string, maximum?: number): void {
  if (value.length === 0) throw new Error(`${name} must not be empty`)
  if (maximum !== undefined && value.length > maximum) {
    throw new Error(`${name} must be at most ${maximum} characters`)
  }
}

function assertTimestamp(value: string, name: string): void {
  if (!ISO_TIMESTAMP.test(value) || Number.isNaN(Date.parse(value))) {
    throw new Error(`${name} must be an ISO UTC timestamp`)
  }
}

function assertSourceTimestamp(value: string, name: string): void {
  if (!SOURCE_TIMESTAMP.test(value) || Number.isNaN(Date.parse(value))) {
    throw new Error(`${name} must be an ISO timestamp with an explicit offset`)
  }
}

function assertDateOnly(value: string, name: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${name} must be a date in YYYY-MM-DD form`)
  }
  const date = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error(`${name} must be a valid date in YYYY-MM-DD form`)
  }
}

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer`)
  }
}

function boardId(employer: CompanySourceSnapshot): string {
  switch (employer.board.provider) {
    case 'greenhouse':
      return employer.board.boardToken
    case 'ashby':
      return employer.board.boardName
    case 'lever':
      return employer.board.site
  }
}

function currentSourceRunGuard(refreshAlias: string): string {
  return `${refreshAlias}.expected_count = (
      SELECT COUNT(*) FROM board_runs AS reserved
      WHERE reserved.run_id = ${refreshAlias}.id
    )
    AND ${refreshAlias}.expected_count = (
      SELECT COUNT(*)
      FROM company_sources AS source
      JOIN companies AS company ON company.id = source.company_id
      WHERE source.status = 'active'
        AND company.status = 'active'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM board_runs AS reserved
      LEFT JOIN companies AS company ON company.id = reserved.company_id
      LEFT JOIN company_sources AS source
        ON source.company_id = reserved.company_id
       AND source.adapter_id = reserved.provider
       AND source.source_key = reserved.board_id
      WHERE reserved.run_id = ${refreshAlias}.id
        AND (
          company.id IS NULL OR
          source.company_id IS NULL OR
          company.status <> 'active' OR
          source.status <> 'active' OR
          source.company_id <> reserved.company_id OR
          source.adapter_id <> reserved.provider OR
          source.source_key <> reserved.board_id OR
          company.revision <> reserved.company_revision OR
          source.revision <> reserved.source_revision
        )
    )`
}

function assertEmployer(employer: CompanySourceSnapshot): void {
  assertText(employer.id, 'employer.id')
  assertText(employer.name, 'employer.name')
  assertText(employer.domain, 'employer.domain')
  if (employer.logo) assertText(employer.logo.path, 'employer.logo.path')
  assertText(boardId(employer), 'employer.board id')
  assertNonNegativeInteger(employer.companyRevision, 'employer.companyRevision')
  assertNonNegativeInteger(employer.sourceRevision, 'employer.sourceRevision')
  assertNonNegativeInteger(employer.sequence, 'employer.sequence')
  if (employer.sequence < 1) throw new Error('employer.sequence must be at least one')
}

function sortedSources(sources: readonly CompanySourceSnapshot[]): CompanySourceSnapshot[] {
  const companyIds = new Set<string>()
  const sequences = new Set<number>()
  const sorted = [...sources].sort(
    (left, right) => left.sequence - right.sequence || left.id.localeCompare(right.id),
  )

  for (const employer of sorted) {
    assertEmployer(employer)
    if (companyIds.has(employer.id)) throw new Error(`Duplicate employer id: ${employer.id}`)
    if (sequences.has(employer.sequence)) {
      throw new Error(`Duplicate employer sequence: ${employer.sequence}`)
    }
    companyIds.add(employer.id)
    sequences.add(employer.sequence)
  }

  return sorted
}

function assertJob(job: Job, employer: CompanySourceSnapshot): void {
  assertText(job.id, 'job.id')
  if (job.companyId !== employer.id) {
    throw new Error(`Job ${job.id} belongs to ${job.companyId}, expected ${employer.id}`)
  }
  assertText(job.title, 'job.title')
  assertText(job.locationLabel, 'job.locationLabel')
  if (!job.sourceUrl.startsWith('https://')) throw new Error(`Job ${job.id} must use an HTTPS URL`)
  assertDateOnly(job.capturedAt, `job ${job.id} capturedAt`)
  if (job.publishedAt !== undefined) {
    assertSourceTimestamp(job.publishedAt, `job ${job.id} publishedAt`)
  }
  if (
    job.borough === undefined ||
    job.locationRuleId === undefined ||
    job.locationRuleVersion === undefined
  ) {
    throw new Error(`Job ${job.id} is missing five-borough location provenance`)
  }
  assertText(job.locationRuleId, `job ${job.id} locationRuleId`)
  assertText(job.locationRuleVersion, `job ${job.id} locationRuleVersion`)
}

function validatedClassifications(
  employer: CompanySourceSnapshot,
  snapshot: BoardSnapshot,
  classifiedJobs: readonly ClassifiedJob[],
): ClassifiedJob[] {
  assertBoardSnapshot(snapshot)
  if (snapshot.companyId !== employer.id) {
    throw new Error(`Snapshot company ${snapshot.companyId} does not match ${employer.id}`)
  }
  if (snapshot.provider !== employer.board.provider) {
    throw new Error(`Snapshot provider ${snapshot.provider} does not match ${employer.board.provider}`)
  }
  if (snapshot.cacheKey !== `${employer.board.provider}:${boardId(employer)}`) {
    throw new Error(`Snapshot cache key does not match ${employer.id}'s reviewed board`)
  }
  assertTimestamp(snapshot.fetchedAt, 'snapshot.fetchedAt')
  if (snapshot.jobs.length !== classifiedJobs.length) {
    throw new Error('Every snapshot job must have exactly one role decision')
  }

  const jobsById = new Map<string, Job>()
  for (const job of snapshot.jobs) {
    assertJob(job, employer)
    if (jobsById.has(job.id)) throw new Error(`Duplicate snapshot job id: ${job.id}`)
    jobsById.set(job.id, job)
  }

  const decisionsById = new Map<string, ClassifiedJob['decision']>()
  for (const classified of classifiedJobs) {
    const jobId = classified.job.id
    if (!jobsById.has(jobId) || classified.job.companyId !== employer.id) {
      throw new Error(`Role decision references unknown job: ${jobId}`)
    }
    if (decisionsById.has(jobId)) throw new Error(`Duplicate role decision for job: ${jobId}`)
    assertText(classified.decision.ruleId, `job ${jobId} role rule id`)
    assertText(classified.decision.ruleVersion, `job ${jobId} role rule version`)
    decisionsById.set(jobId, classified.decision)
  }

  return snapshot.jobs.map((job) => {
    const decision = decisionsById.get(job.id)
    if (decision === undefined) throw new Error(`Missing role decision for job: ${job.id}`)
    return { job, decision }
  })
}

export async function readRefreshRunState(
  db: D1Database,
  runId: string,
): Promise<RefreshRunState | null> {
  assertText(runId, 'runId')
  const row = await db.prepare('SELECT state FROM refresh_runs WHERE id = ?').bind(runId).first<RefreshRunStateRow>()
  return row === null ? null : enumValue(row, 'state', REFRESH_STATES)
}

export async function readRefreshRunSourceStatus(
  db: D1Database,
  runId: string,
): Promise<RefreshRunSourceStatus | null> {
  assertText(runId, 'runId')
  const row = await db
    .prepare(
      `SELECT refresh.state,
              CASE WHEN ${currentSourceRunGuard('refresh')} THEN 1 ELSE 0 END AS source_current
       FROM refresh_runs AS refresh
       WHERE refresh.id = ?`,
    )
    .bind(runId)
    .first<RefreshRunSourceStatusRow>()
  if (row === null) return null
  return {
    state: enumValue(row, 'state', REFRESH_STATES),
    current: integerField(row, 'source_current') === 1,
  }
}

async function readActiveRun(db: D1Database): Promise<RefreshRun | null> {
  const row = await db
    .prepare(
      `SELECT *
       FROM refresh_runs
       WHERE state IN ('queued', 'running', 'finalizing')
       ORDER BY created_at, id
       LIMIT 1`,
    )
    .first<RefreshRunRow>()
  return row === null ? null : mapRefreshRun(row)
}

export type RefreshRunReservation = {
  run: RefreshRun
  created: boolean
}

export class SourceSnapshotChangedError extends Error {
  constructor() {
    super('Company source snapshot changed before refresh reservation')
    this.name = 'SourceSnapshotChangedError'
  }
}

export async function reserveRefreshRun(
  db: D1Database,
  source: RefreshSource,
  sources: readonly CompanySourceSnapshot[],
  now = new Date().toISOString(),
  createId = (): string => crypto.randomUUID(),
): Promise<RefreshRunReservation> {
  assertTimestamp(now, 'now')
  const active = await readActiveRun(db)
  if (active !== null) return { run: active, created: false }

  const employers = sortedSources(sources)
  const id = createId()
  assertText(id, 'refresh run id')
  const boardRows = employers.map((employer) => ({
    companyId: employer.id,
    sequence: employer.sequence,
    companyRevision: employer.companyRevision,
    sourceRevision: employer.sourceRevision,
    provider: employer.board.provider,
    boardId: boardId(employer),
  }))
  // The migration-owned dispatch trigger and INSERT RETURNING keep reservation
  // to one run statement plus one statement per JSON board chunk.
  const boardChunks = serializeD1Chunks(boardRows, 1, 4, 'company source snapshot')
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO refresh_runs (
           id, source, state, expected_count, settled_count, successful_count,
           failed_count, created_at, started_at
         )
         VALUES (?, ?, 'running', ?, 0, 0, 0, ?, ?)
         RETURNING *`,
      )
      .bind(
        id,
        source,
        employers.length,
        now,
        now,
      ),
  ]
  for (const boardChunk of boardChunks) {
    statements.push(
      db
        .prepare(
          `INSERT INTO board_runs (
             run_id, company_id, sequence, company_revision, source_revision,
             provider, board_id, state, attempt_count
           )
           SELECT
             ?,
             json_extract(value, '$.companyId'),
             json_extract(value, '$.sequence'),
             json_extract(value, '$.companyRevision'),
             json_extract(value, '$.sourceRevision'),
             json_extract(value, '$.provider'),
             json_extract(value, '$.boardId'),
             'queued',
             0
           FROM json_each(?)`,
        )
        .bind(id, boardChunk),
    )
  }

  let results: D1Result<RefreshRunRow>[]
  try {
    results = await db.batch<RefreshRunRow>(statements)
  } catch (error) {
    const winner = await readActiveRun(db)
    if (winner !== null) return { run: winner, created: false }
    throw error
  }

  const created = results[0]?.results[0]
  if (created === undefined) {
    throw new Error(`Refresh run ${id} was not created`)
  }
  const run = mapRefreshRun(created)
  const sourceStatus = await readRefreshRunSourceStatus(db, run.id)
  if (sourceStatus === null || !sourceStatus.current) {
    await cancelRefreshRunForSourceDrift(db, run.id, now)
    throw new SourceSnapshotChangedError()
  }
  return { run, created: true }
}

export async function createOrReuseRefreshRun(
  db: D1Database,
  source: RefreshSource,
  sources: readonly CompanySourceSnapshot[],
  now = new Date().toISOString(),
  createId = (): string => crypto.randomUUID(),
): Promise<RefreshRun> {
  return (await reserveRefreshRun(db, source, sources, now, createId)).run
}

export async function claimRefreshRunDispatch(
  db: D1Database,
  runId: string,
  now = new Date().toISOString(),
  leaseMilliseconds = REFRESH_DISPATCH_LEASE_MS,
  createToken = (): string => crypto.randomUUID(),
): Promise<RefreshRunDispatchClaim | null> {
  assertText(runId, 'runId')
  assertTimestamp(now, 'now')
  if (!Number.isSafeInteger(leaseMilliseconds) || leaseMilliseconds < 1) {
    throw new Error('leaseMilliseconds must be a positive safe integer')
  }
  const token = createToken()
  assertText(token, 'dispatch claim token')
  const leaseExpiresAt = new Date(Date.parse(now) + leaseMilliseconds).toISOString()
  const result = await db
    .prepare(
      `UPDATE refresh_run_dispatch
       SET state = 'sending',
           claim_token = ?,
           lease_expires_at = ?,
           dispatched_at = NULL
       WHERE run_id = ?
         AND (
           state = 'pending' OR
           (state = 'sending' AND lease_expires_at <= ?)
         )
         AND EXISTS (
           SELECT 1
           FROM refresh_runs AS refresh
           WHERE refresh.id = ?
             AND refresh.state IN ('queued', 'running')
             AND ${currentSourceRunGuard('refresh')}
         )`,
    )
    .bind(token, leaseExpiresAt, runId, now, runId)
    .run()
  return result.meta.changes === 1 ? { token, leaseExpiresAt } : null
}

export async function listUnsentRefreshQueueOutbox(
  db: D1Database,
  runId: string,
  claimToken: string,
  limit = 100,
): Promise<RefreshQueueOutboxRow[]> {
  assertText(runId, 'runId')
  assertText(claimToken, 'claimToken')
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('limit must be an integer between 1 and 100')
  }
  const result = await db
    .prepare(
      `SELECT outbox.company_id, outbox.sequence, board.provider, board.board_id
       FROM refresh_queue_outbox AS outbox
       JOIN board_runs AS board
         ON board.run_id = outbox.run_id
        AND board.company_id = outbox.company_id
       WHERE outbox.run_id = ?
         AND outbox.sent_at IS NULL
         AND EXISTS (
           SELECT 1
           FROM refresh_run_dispatch AS dispatch
           WHERE dispatch.run_id = outbox.run_id
             AND dispatch.state = 'sending'
             AND dispatch.claim_token = ?
         )
         AND EXISTS (
           SELECT 1
           FROM refresh_runs AS refresh
           WHERE refresh.id = outbox.run_id
             AND refresh.state IN ('queued', 'running')
             AND ${currentSourceRunGuard('refresh')}
         )
       ORDER BY outbox.sequence, outbox.company_id
       LIMIT ?`,
    )
    .bind(runId, claimToken, limit)
    .all<RefreshQueueOutboxD1Row>()
  return result.results.map(mapRefreshQueueOutboxRow)
}

export async function markRefreshQueueOutboxSent(
  db: D1Database,
  runId: string,
  companyIds: readonly string[],
  claimToken: string,
  now = new Date().toISOString(),
  leaseMilliseconds = REFRESH_DISPATCH_LEASE_MS,
): Promise<boolean> {
  assertText(runId, 'runId')
  assertText(claimToken, 'claimToken')
  assertTimestamp(now, 'now')
  if (!Number.isSafeInteger(leaseMilliseconds) || leaseMilliseconds < 1) {
    throw new Error('leaseMilliseconds must be a positive safe integer')
  }
  if (companyIds.length < 1 || companyIds.length > 100) {
    throw new Error('companyIds must contain between 1 and 100 entries')
  }
  const uniqueCompanyIds = new Set(companyIds)
  if (uniqueCompanyIds.size !== companyIds.length) throw new Error('companyIds must be unique')
  for (const companyId of companyIds) assertText(companyId, 'companyId')
  const leaseExpiresAt = new Date(Date.parse(now) + leaseMilliseconds).toISOString()
  const serializedCompanyIds = JSON.stringify(companyIds)
  const results = await db.batch([
    db
      .prepare(
        `UPDATE refresh_queue_outbox
         SET sent_at = ?
         WHERE run_id = ?
           AND sent_at IS NULL
           AND company_id IN (SELECT value FROM json_each(?))
           AND EXISTS (
             SELECT 1
             FROM refresh_run_dispatch AS dispatch
             WHERE dispatch.run_id = refresh_queue_outbox.run_id
               AND dispatch.state = 'sending'
               AND dispatch.claim_token = ?
           )
           AND EXISTS (
             SELECT 1
             FROM refresh_runs AS refresh
             WHERE refresh.id = refresh_queue_outbox.run_id
               AND refresh.state IN ('queued', 'running')
               AND ${currentSourceRunGuard('refresh')}
           )`,
      )
      .bind(now, runId, serializedCompanyIds, claimToken),
    db
      .prepare(
        `UPDATE refresh_run_dispatch
        SET lease_expires_at = ?
        WHERE run_id = ? AND state = 'sending' AND claim_token = ?
          AND EXISTS (
            SELECT 1
            FROM refresh_runs AS refresh
            WHERE refresh.id = refresh_run_dispatch.run_id
              AND refresh.state IN ('queued', 'running')
              AND ${currentSourceRunGuard('refresh')}
          )`,
      )
      .bind(leaseExpiresAt, runId, claimToken),
  ])
  return results[0]?.meta.changes === companyIds.length && results[1]?.meta.changes === 1
}

export async function completeRefreshRunDispatch(
  db: D1Database,
  runId: string,
  claimToken: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  assertText(runId, 'runId')
  assertText(claimToken, 'claimToken')
  assertTimestamp(now, 'now')
  const result = await db
    .prepare(
      `UPDATE refresh_run_dispatch
       SET state = 'sent',
           claim_token = NULL,
           lease_expires_at = NULL,
           dispatched_at = ?
       WHERE run_id = ?
         AND state = 'sending'
         AND claim_token = ?
         AND NOT EXISTS (
           SELECT 1
           FROM refresh_queue_outbox AS outbox
           WHERE outbox.run_id = refresh_run_dispatch.run_id
             AND outbox.sent_at IS NULL
         )
         AND EXISTS (
           SELECT 1
           FROM refresh_runs AS refresh
           WHERE refresh.id = refresh_run_dispatch.run_id
             AND refresh.state IN ('queued', 'running')
             AND ${currentSourceRunGuard('refresh')}
         )`,
    )
    .bind(now, runId, claimToken)
    .run()
  return result.meta.changes === 1
}

export async function releaseRefreshRunDispatch(
  db: D1Database,
  runId: string,
  claimToken: string,
): Promise<boolean> {
  assertText(runId, 'runId')
  assertText(claimToken, 'claimToken')
  const result = await db
    .prepare(
      `UPDATE refresh_run_dispatch
       SET state = 'pending',
           claim_token = NULL,
           lease_expires_at = NULL,
           dispatched_at = NULL
       WHERE run_id = ? AND state = 'sending' AND claim_token = ?`,
    )
    .bind(runId, claimToken)
    .run()
  return result.meta.changes === 1
}

export async function claimBoardRun(
  db: D1Database,
  runId: string,
  companyId: string,
  now = new Date().toISOString(),
  leaseMilliseconds = BOARD_RUN_LEASE_MS,
  createToken = (): string => crypto.randomUUID(),
): Promise<BoardRunClaim | null> {
  assertText(runId, 'runId')
  assertText(companyId, 'companyId')
  assertTimestamp(now, 'now')
  if (!Number.isSafeInteger(leaseMilliseconds) || leaseMilliseconds < 1) {
    throw new Error('leaseMilliseconds must be a positive safe integer')
  }
  const token = createToken()
  assertText(token, 'claim token')
  const leaseExpiresAt = new Date(Date.parse(now) + leaseMilliseconds).toISOString()
  const result = await db
    .prepare(
      `UPDATE board_runs
       SET state = 'running',
           attempt_count = attempt_count + 1,
           claim_token = ?,
           started_at = ?,
           lease_expires_at = ?
       WHERE run_id = ?
         AND company_id = ?
         AND (
           state = 'queued' OR
           (state = 'running' AND lease_expires_at <= ?)
         )
         AND EXISTS (
           SELECT 1 FROM refresh_runs
           WHERE id = ? AND state = 'running'
         )`,
    )
    .bind(token, now, leaseExpiresAt, runId, companyId, now, runId)
    .run()
  return result.meta.changes === 1 ? { token, leaseExpiresAt } : null
}

export async function claimBoardRunForConsumer(
  db: D1Database,
  runId: string,
  employer: CompanySourceSnapshot,
  now = new Date().toISOString(),
  leaseMilliseconds = BOARD_RUN_LEASE_MS,
  createToken = (): string => crypto.randomUUID(),
): Promise<BoardRunConsumerClaimOutcome> {
  assertText(runId, 'runId')
  assertEmployer(employer)
  assertTimestamp(now, 'now')
  if (!Number.isSafeInteger(leaseMilliseconds) || leaseMilliseconds < 1) {
    throw new Error('leaseMilliseconds must be a positive safe integer')
  }
  const token = createToken()
  assertText(token, 'claim token')
  const provider = employer.board.provider
  const employerBoardId = boardId(employer)
  const leaseExpiresAt = new Date(Date.parse(now) + leaseMilliseconds).toISOString()
  const results = await db.batch<BoardRunConsumerClaimRow>([
    db
      .prepare(
        `UPDATE board_runs
         SET state = 'running',
             attempt_count = attempt_count + 1,
             claim_token = ?,
             started_at = ?,
             lease_expires_at = ?
         WHERE run_id = ?
           AND company_id = ?
           AND provider = ?
           AND board_id = ?
           AND (
             state = 'queued' OR
             (state = 'running' AND lease_expires_at <= ?)
           )
           AND EXISTS (
             SELECT 1 FROM refresh_runs AS refresh
             WHERE refresh.id = ?
               AND refresh.state = 'running'
               AND ${currentSourceRunGuard('refresh')}
           )
           AND EXISTS (
             SELECT 1
             FROM companies AS company
             JOIN company_sources AS source ON source.company_id = company.id
             WHERE company.id = board_runs.company_id
               AND company.status = 'active'
               AND source.status = 'active'
               AND source.adapter_id = board_runs.provider
               AND source.source_key = board_runs.board_id
               AND company.revision = board_runs.company_revision
               AND source.revision = board_runs.source_revision
           )`,
      )
      .bind(
        token,
        now,
        leaseExpiresAt,
        runId,
        employer.id,
        provider,
        employerBoardId,
        now,
        runId,
      ),
    db
      .prepare(
        `SELECT board.state AS board_state, board.lease_expires_at,
                board.provider, board.board_id, board.company_revision, board.source_revision,
                refresh.state AS refresh_state,
                company.status AS current_company_status,
                company.revision AS current_company_revision,
                source.status AS current_source_status,
                source.revision AS current_source_revision,
                source.adapter_id AS current_provider,
                source.source_key AS current_board_id
         FROM board_runs AS board
         JOIN refresh_runs AS refresh ON refresh.id = board.run_id
         LEFT JOIN companies AS company ON company.id = board.company_id
         LEFT JOIN company_sources AS source
           ON source.company_id = board.company_id
          AND source.adapter_id = board.provider
          AND source.source_key = board.board_id
         WHERE board.run_id = ? AND board.company_id = ?`,
      )
      .bind(runId, employer.id),
  ])
  if (results[0]?.meta.changes === 1) return { status: 'claimed', token, leaseExpiresAt }

  const row = results[1]?.results[0]
  if (row === undefined) return { status: 'missing' }
  const refreshState = enumValue(row, 'refresh_state', REFRESH_STATES)
  if (refreshState !== 'queued' && refreshState !== 'running') return { status: 'terminal' }
  const storedProvider = enumValue(row, 'provider', BOARD_PROVIDERS)
  const storedBoardId = stringField(row, 'board_id')
  const storedCompanyRevision = integerField(row, 'company_revision')
  const storedSourceRevision = integerField(row, 'source_revision')
  const currentCompanyStatus = nullableStringField(row, 'current_company_status')
  const currentSourceStatus = nullableStringField(row, 'current_source_status')
  const currentCompanyRevision = nullableIntegerField(row, 'current_company_revision')
  const currentSourceRevision = nullableIntegerField(row, 'current_source_revision')
  const currentProvider = nullableStringField(row, 'current_provider')
  const currentBoardId = nullableStringField(row, 'current_board_id')
  if (
    currentCompanyStatus !== 'active' ||
    currentSourceStatus !== 'active' ||
    currentCompanyRevision !== storedCompanyRevision ||
    currentSourceRevision !== storedSourceRevision ||
    currentProvider === null ||
    currentBoardId === null ||
    storedProvider !== currentProvider ||
    storedBoardId !== currentBoardId ||
    storedProvider !== provider ||
    storedBoardId !== employerBoardId
  ) {
    return { status: 'source-drift' }
  }

  const boardState = stringField(row, 'board_state')
  if (boardState === 'succeeded' || boardState === 'failed') return { status: 'terminal' }
  if (boardState === 'running') {
    const currentLeaseExpiresAt = nullableStringField(row, 'lease_expires_at')
    if (currentLeaseExpiresAt !== null && Date.parse(currentLeaseExpiresAt) > Date.parse(now)) {
      return { status: 'busy', leaseExpiresAt: currentLeaseExpiresAt }
    }
  }
  // An eligible queued or expired row should have been claimed by the first
  // statement. If SQLite/D1 reports a lost race, retry promptly rather than
  // acknowledging unsettled work as terminal.
  return { status: 'busy', leaseExpiresAt: now }
}

export async function refreshRunHasBoard(
  db: D1Database,
  runId: string,
  companyId: string,
): Promise<boolean> {
  assertText(runId, 'runId')
  assertText(companyId, 'companyId')
  const row = await db
    .prepare('SELECT 1 AS present FROM board_runs WHERE run_id = ? AND company_id = ?')
    .bind(runId, companyId)
    .first<{ present: number }>()
  return row?.present === 1
}

export async function cancelRefreshRunForSourceDrift(
  db: D1Database,
  runId: string,
  now = new Date().toISOString(),
): Promise<SourceDriftCancellationResult> {
  assertText(runId, 'runId')
  assertTimestamp(now, 'now')
  const results = await db.batch<RefreshRunStateRow>([
    db
      .prepare(
        `UPDATE board_runs
         SET state = 'failed',
             attempt_count = MAX(attempt_count, 1),
             claim_token = NULL,
             lease_expires_at = NULL,
             started_at = COALESCE(started_at, ?),
             finished_at = ?,
             fetched_at = NULL,
             job_count = NULL,
             error_code = 'source-drift',
             error_message = 'company source snapshot changed during refresh'
         WHERE run_id = ?
           AND state IN ('queued', 'running')
           AND EXISTS (
             SELECT 1 FROM refresh_runs
             WHERE id = ? AND state IN ('queued', 'running', 'finalizing')
           )`,
      )
      .bind(now, now, runId, runId),
    db
      .prepare(
        `UPDATE refresh_queue_outbox
         SET sent_at = COALESCE(sent_at, ?)
         WHERE run_id = ?
           AND EXISTS (
             SELECT 1 FROM refresh_runs
             WHERE id = ? AND state IN ('queued', 'running', 'finalizing')
           )`,
      )
      .bind(now, runId, runId),
    db
      .prepare(
        `UPDATE refresh_run_dispatch
         SET state = 'sent',
             claim_token = NULL,
             lease_expires_at = NULL,
             dispatched_at = COALESCE(dispatched_at, ?)
         WHERE run_id = ?
           AND EXISTS (
             SELECT 1 FROM refresh_runs
             WHERE id = ? AND state IN ('queued', 'running', 'finalizing')
           )`,
      )
      .bind(now, runId, runId),
    db
      .prepare(
        `UPDATE refresh_runs
         SET state = 'failed',
             settled_count = (
               SELECT COUNT(*) FROM board_runs WHERE run_id = refresh_runs.id
             ),
             successful_count = (
               SELECT COUNT(*) FROM board_runs
               WHERE run_id = refresh_runs.id AND state = 'succeeded'
             ),
             failed_count = (
               SELECT COUNT(*) FROM board_runs
               WHERE run_id = refresh_runs.id AND state = 'failed'
             ),
             started_at = COALESCE(started_at, ?),
             completed_at = ?,
             published_at = NULL,
             publication_key = NULL,
             publication_version = NULL
         WHERE id = ? AND state IN ('queued', 'running', 'finalizing')`,
      )
      .bind(now, now, runId),
    db.prepare('SELECT state FROM refresh_runs WHERE id = ?').bind(runId),
  ])

  if (results[3]?.meta.changes === 1) return { status: 'cancelled' }
  const row = results[4]?.results[0]
  if (row === undefined) return { status: 'missing' }
  const state = enumValue(row, 'state', REFRESH_STATES)
  if (state === 'queued' || state === 'running' || state === 'finalizing') {
    throw new Error(`Could not cancel stale refresh run ${runId}`)
  }
  return { status: 'terminal' }
}

export async function releaseBoardRunClaim(
  db: D1Database,
  runId: string,
  companyId: string,
  claimToken: string,
): Promise<boolean> {
  assertText(runId, 'runId')
  assertText(companyId, 'companyId')
  assertText(claimToken, 'claimToken')
  const result = await db
    .prepare(
      `UPDATE board_runs
       SET state = 'queued',
           claim_token = NULL,
           lease_expires_at = NULL,
           started_at = NULL
       WHERE run_id = ?
         AND company_id = ?
         AND state = 'running'
         AND claim_token = ?
         AND EXISTS (
           SELECT 1 FROM refresh_runs
           WHERE id = ? AND state = 'running'
         )`,
    )
    .bind(runId, companyId, claimToken, runId)
    .run()
  return result.meta.changes === 1
}

export async function applySuccessfulBoard(
  db: D1Database,
  runId: string,
  employer: CompanySourceSnapshot,
  snapshot: BoardSnapshot,
  classifiedJobs: readonly ClassifiedJob[],
  claimToken: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  assertText(runId, 'runId')
  assertText(claimToken, 'claimToken')
  assertEmployer(employer)
  assertTimestamp(now, 'now')
  const jobs = validatedClassifications(employer, snapshot, classifiedJobs)
  const provider = employer.board.provider
  const employerBoardId = boardId(employer)
  const transitionGuard = `EXISTS (
    SELECT 1
    FROM board_runs AS claimed
    JOIN refresh_runs AS refresh ON refresh.id = claimed.run_id
    WHERE claimed.run_id = ?
      AND claimed.company_id = ?
      AND claimed.state = 'running'
      AND claimed.claim_token = ?
      AND claimed.provider = ?
      AND claimed.board_id = ?
      AND refresh.state = 'running'
      AND ${currentSourceRunGuard('refresh')}
  )`
  const jobRows = jobs.map(({ job, decision }) => ({
    id: job.id,
    title: job.title.trim(),
    locationLabel: job.locationLabel.trim(),
    team: job.team?.trim() ?? null,
    department: job.department?.trim() ?? null,
    workplaceType: job.workplaceType,
    source: job.source,
    sourceUrl: job.sourceUrl,
    publishedAt: job.publishedAt ?? null,
    capturedAt: job.capturedAt,
    borough: job.borough,
    locationRuleId: job.locationRuleId,
    locationRuleVersion: job.locationRuleVersion,
    roleEligible: decision.eligible ? 1 : 0,
    roleFamily: decision.eligible ? decision.roleFamily : null,
    roleRuleId: decision.ruleId,
    roleRuleVersion: decision.ruleVersion,
  }))
  // Reserve the four fixed statements below plus claim/finalization, four
  // publication reads, KV publication, and the two-statement publication
  // commit that can occur in the same Queue invocation.
  const jobChunks = serializeD1Chunks(jobRows, 2, 14, `board ${employer.id} jobs`)
  // A single D1 batch is the transaction boundary. Expanding normalized rows
  // through json_each keeps a complete board refresh below the Workers Free
  // limit of 50 D1 queries regardless of the number of jobs on that board.
  const statements: D1PreparedStatement[] = []
  for (const serializedJobs of jobChunks) {
    statements.push(
      db
        .prepare(
          `INSERT INTO jobs (
           id, company_id, provider, board_id, title, location_label, team,
           department, workplace_type, source, source_url, published_at,
           captured_at, borough, location_rule_id, location_rule_version,
           role_eligible, role_family, role_rule_id, role_rule_version,
           first_seen_at, last_seen_at, active
         )
         SELECT
           json_extract(value, '$.id'), ?, ?, ?,
           json_extract(value, '$.title'),
           json_extract(value, '$.locationLabel'),
           json_extract(value, '$.team'),
           json_extract(value, '$.department'),
           json_extract(value, '$.workplaceType'),
           json_extract(value, '$.source'),
           json_extract(value, '$.sourceUrl'),
           json_extract(value, '$.publishedAt'),
           json_extract(value, '$.capturedAt'),
           json_extract(value, '$.borough'),
           json_extract(value, '$.locationRuleId'),
           json_extract(value, '$.locationRuleVersion'),
           json_extract(value, '$.roleEligible'),
           json_extract(value, '$.roleFamily'),
           json_extract(value, '$.roleRuleId'),
           json_extract(value, '$.roleRuleVersion'),
           ?, ?, 1
         FROM json_each(?)
         WHERE ${transitionGuard}
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           location_label = excluded.location_label,
           team = excluded.team,
           department = excluded.department,
           workplace_type = excluded.workplace_type,
           source = excluded.source,
           source_url = excluded.source_url,
           published_at = excluded.published_at,
           captured_at = excluded.captured_at,
           borough = excluded.borough,
           location_rule_id = excluded.location_rule_id,
           location_rule_version = excluded.location_rule_version,
           role_eligible = excluded.role_eligible,
           role_family = excluded.role_family,
           role_rule_id = excluded.role_rule_id,
           role_rule_version = excluded.role_rule_version,
           last_seen_at = excluded.last_seen_at,
           active = 1
         WHERE jobs.company_id = excluded.company_id
           AND jobs.provider = excluded.provider
           AND jobs.board_id = excluded.board_id`,
        )
        .bind(
          employer.id,
          provider,
          employerBoardId,
          now,
          now,
          serializedJobs,
          runId,
          employer.id,
          claimToken,
          provider,
          employerBoardId,
        ),
      db
        .prepare(
          `INSERT INTO job_observations (run_id, company_id, job_id, observed_at)
           SELECT ?, ?, json_extract(value, '$.id'), ?
           FROM json_each(?)
           WHERE ${transitionGuard}
           ON CONFLICT(run_id, company_id, job_id) DO UPDATE SET
             observed_at = excluded.observed_at`,
        )
        .bind(
          runId,
          employer.id,
          now,
          serializedJobs,
          runId,
          employer.id,
          claimToken,
          provider,
          employerBoardId,
        ),
    )
  }

  statements.push(
    db
      .prepare(
        `UPDATE jobs
         SET active = 0
         WHERE company_id = ?
           AND active = 1
           AND ${transitionGuard}
           AND NOT EXISTS (
             SELECT 1
             FROM job_observations AS observation
             WHERE observation.run_id = ?
               AND observation.company_id = ?
               AND observation.job_id = jobs.id
           )`,
      )
      .bind(
        employer.id,
        runId,
        employer.id,
        claimToken,
        provider,
        employerBoardId,
        runId,
        employer.id,
      ),
    db
      .prepare(
        `INSERT INTO board_state (
           company_id, provider, board_id, last_attempt_run_id,
           last_attempt_at, last_outcome, last_error_code, last_error_message,
           last_good_run_id, last_good_provider, last_good_board_id,
           last_good_fetched_at, last_good_job_count
         )
         SELECT ?, ?, ?, ?, ?, 'succeeded', NULL, NULL, ?, ?, ?, ?, ?
         WHERE ${transitionGuard}
         ON CONFLICT(company_id) DO UPDATE SET
           provider = excluded.provider,
           board_id = excluded.board_id,
           last_attempt_run_id = excluded.last_attempt_run_id,
           last_attempt_at = excluded.last_attempt_at,
           last_outcome = excluded.last_outcome,
           last_error_code = NULL,
           last_error_message = NULL,
           last_good_run_id = excluded.last_good_run_id,
           last_good_provider = excluded.last_good_provider,
           last_good_board_id = excluded.last_good_board_id,
           last_good_fetched_at = excluded.last_good_fetched_at,
           last_good_job_count = excluded.last_good_job_count`,
      )
      .bind(
        employer.id,
        provider,
        employerBoardId,
        runId,
        now,
        runId,
        provider,
        employerBoardId,
        snapshot.fetchedAt,
        jobs.length,
        runId,
        employer.id,
        claimToken,
        provider,
        employerBoardId,
      ),
    db
      .prepare(
        `UPDATE refresh_runs
         SET settled_count = settled_count + 1,
             successful_count = successful_count + 1
         WHERE id = ?
           AND state = 'running'
           AND ${currentSourceRunGuard('refresh_runs')}
           AND EXISTS (
             SELECT 1 FROM board_runs
             WHERE run_id = ? AND company_id = ? AND state = 'running'
               AND claim_token = ? AND provider = ? AND board_id = ?
           )`,
      )
      .bind(runId, runId, employer.id, claimToken, provider, employerBoardId),
    db
      .prepare(
        `UPDATE board_runs
         SET state = 'succeeded',
             claim_token = NULL,
             lease_expires_at = NULL,
             finished_at = ?,
             fetched_at = ?,
             job_count = ?,
             error_code = NULL,
             error_message = NULL
         WHERE run_id = ?
           AND company_id = ?
           AND state = 'running'
           AND claim_token = ?
           AND provider = ?
           AND board_id = ?
           AND EXISTS (
             SELECT 1 FROM refresh_runs AS refresh
             WHERE refresh.id = ?
               AND refresh.state = 'running'
               AND ${currentSourceRunGuard('refresh')}
           )`,
      )
      .bind(
        now,
        snapshot.fetchedAt,
        jobs.length,
        runId,
        employer.id,
        claimToken,
        provider,
        employerBoardId,
        runId,
      ),
  )

  const results = await db.batch(statements)
  return results.at(-1)?.meta.changes === 1
}

export async function applyFailedBoard(
  db: D1Database,
  runId: string,
  employer: CompanySourceSnapshot,
  error: SanitizedBoardError,
  claimToken: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  assertText(runId, 'runId')
  assertText(claimToken, 'claimToken')
  assertEmployer(employer)
  assertTimestamp(now, 'now')
  assertText(error.code, 'error.code', 128)
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(error.code)) {
    throw new Error('error.code must be lowercase kebab-case')
  }
  assertText(error.message, 'error.message', 1000)
  const provider = employer.board.provider
  const employerBoardId = boardId(employer)
  const transitionGuard = `EXISTS (
    SELECT 1
    FROM board_runs AS pending
    JOIN refresh_runs AS refresh ON refresh.id = pending.run_id
    WHERE pending.run_id = ?
      AND pending.company_id = ?
      AND pending.state = 'running'
      AND pending.claim_token = ?
      AND pending.provider = ?
      AND pending.board_id = ?
      AND refresh.state = 'running'
      AND ${currentSourceRunGuard('refresh')}
  )`

  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO board_state (
           company_id, provider, board_id, last_attempt_run_id,
           last_attempt_at, last_outcome, last_error_code, last_error_message,
           last_good_run_id, last_good_provider, last_good_board_id,
           last_good_fetched_at, last_good_job_count
         )
         SELECT ?, ?, ?, ?, ?, 'failed', ?, ?, NULL, NULL, NULL, NULL, NULL
         WHERE ${transitionGuard}
         ON CONFLICT(company_id) DO UPDATE SET
           provider = excluded.provider,
           board_id = excluded.board_id,
           last_attempt_run_id = excluded.last_attempt_run_id,
           last_attempt_at = excluded.last_attempt_at,
           last_outcome = excluded.last_outcome,
           last_error_code = excluded.last_error_code,
           last_error_message = excluded.last_error_message`,
      )
      .bind(
        employer.id,
        provider,
        employerBoardId,
        runId,
        now,
        error.code,
        error.message,
        runId,
        employer.id,
        claimToken,
        provider,
        employerBoardId,
      ),
    db
      .prepare(
        `UPDATE refresh_runs
         SET settled_count = settled_count + 1,
             failed_count = failed_count + 1
         WHERE id = ?
           AND state = 'running'
           AND ${currentSourceRunGuard('refresh_runs')}
           AND EXISTS (
             SELECT 1 FROM board_runs
             WHERE run_id = ?
               AND company_id = ?
               AND state = 'running'
               AND claim_token = ?
               AND provider = ?
               AND board_id = ?
           )`,
      )
      .bind(runId, runId, employer.id, claimToken, provider, employerBoardId),
    db
      .prepare(
        `UPDATE board_runs
         SET state = 'failed',
             claim_token = NULL,
             lease_expires_at = NULL,
             finished_at = ?,
             fetched_at = NULL,
             job_count = NULL,
             error_code = ?,
             error_message = ?
         WHERE run_id = ?
           AND company_id = ?
           AND state = 'running'
           AND claim_token = ?
           AND provider = ?
           AND board_id = ?
           AND EXISTS (
             SELECT 1 FROM refresh_runs AS refresh
             WHERE refresh.id = ?
               AND refresh.state = 'running'
               AND ${currentSourceRunGuard('refresh')}
           )`,
      )
      .bind(
        now,
        error.code,
        error.message,
        runId,
        employer.id,
        claimToken,
        provider,
        employerBoardId,
        runId,
      ),
  ])
  return results.at(-1)?.meta.changes === 1
}

export async function claimRunFinalization(
  db: D1Database,
  runId: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  assertText(runId, 'runId')
  assertTimestamp(now, 'now')
  const result = await db
    .prepare(
      `UPDATE refresh_runs
       SET state = 'finalizing'
       WHERE id = ?
         AND state = 'running'
         AND settled_count = expected_count
         AND ${currentSourceRunGuard('refresh_runs')}`,
    )
    .bind(runId)
    .run()
  return result.meta.changes === 1
}

export async function listPublishableJobs(db: D1Database): Promise<PublishableJobRow[]> {
  const result = await db
    .prepare(
      `SELECT
         DENSE_RANK() OVER (
           ORDER BY company.seed_sequence IS NULL, company.seed_sequence, company.id
         ) AS sequence,
         board.company_id,
         job.id,
         job.title,
         job.location_label,
         job.team,
         job.department,
         job.workplace_type,
         job.source,
         job.source_url,
         job.published_at,
         job.captured_at,
         job.borough,
         job.location_rule_id,
         job.location_rule_version,
         job.role_family,
         job.role_rule_id,
         job.role_rule_version
       FROM jobs AS job
       JOIN board_state AS board
         ON board.company_id = job.company_id
         AND board.last_good_provider = job.provider
         AND board.last_good_board_id = job.board_id
       JOIN companies AS company ON company.id = job.company_id
       WHERE job.active = 1
         AND job.role_eligible = 1
       ORDER BY sequence, board.company_id, job.title COLLATE NOCASE, job.id`,
    )
    .all<PublishableJobD1Row>()
  return result.results.map(mapPublishableJob)
}

export async function listPublishedCompanies(
  db: D1Database,
  runId: string,
): Promise<PublishedCompanyData[]> {
  assertText(runId, 'runId')
  const [boardResult, jobs] = await Promise.all([
    db
      .prepare(
        `SELECT
           DENSE_RANK() OVER (
             ORDER BY company.seed_sequence IS NULL, company.seed_sequence, company.id
           ) AS sequence,
           board.company_id,
           company.display_name AS company_name,
           company.canonical_domain AS company_domain,
           json_extract(company.logo_json, '$.path') AS logo_path,
           anchor.kind AS anchor_kind,
           anchor.confidence_level AS anchor_confidence_level,
           anchor.label AS anchor_label,
           anchor.address AS anchor_address,
           anchor.borough AS anchor_borough,
           anchor.latitude AS anchor_latitude,
           anchor.longitude AS anchor_longitude,
           anchor.reviewed_at AS anchor_reviewed_at,
           board.last_good_run_id, board.last_good_provider,
           board.last_good_board_id, board.last_good_fetched_at
         FROM board_state AS board
         JOIN companies AS company ON company.id = board.company_id
         LEFT JOIN company_anchors AS anchor ON anchor.company_id = company.id
         JOIN board_runs AS current
           ON current.company_id = board.company_id
          AND current.run_id = ?
         WHERE board.last_good_run_id IS NOT NULL
           AND company.status = 'active'
         ORDER BY sequence, board.company_id`,
      )
      .bind(runId)
      .all<PublishedCompanyRow>(),
    listPublishableJobs(db),
  ])
  const jobsByCompany = new Map<string, PublishableJobRow[]>()
  for (const job of jobs) {
    jobsByCompany.set(job.companyId, [...(jobsByCompany.get(job.companyId) ?? []), job])
  }
  return boardResult.results.map((row): PublishedCompanyData => {
    const companyId = stringField(row, 'company_id')
    const lastGoodRunId = stringField(row, 'last_good_run_id')
    const anchorKind = nullableStringField(row, 'anchor_kind')
    const logoPath = nullableStringField(row, 'logo_path')
    const company: PublishedCompanyData['company'] = {
      id: companyId,
      name: stringField(row, 'company_name'),
      domain: stringField(row, 'company_domain'),
      location: anchorKind === null
        ? { state: 'unanchored' }
        : nullableStringField(row, 'anchor_borough') === null
          ? { state: 'unanchored', office: mapCompanyOfficeAddress(row) }
          : { state: 'anchored', office: mapCompanyOffice(row) },
    }
    if (logoPath !== null) company.logoPath = logoPath
    return {
      sequence: integerField(row, 'sequence'),
      company,
      source: {
        provider: enumValue(row, 'last_good_provider', BOARD_PROVIDERS),
        boardId: stringField(row, 'last_good_board_id'),
        lastGoodAt: stringField(row, 'last_good_fetched_at'),
        state: lastGoodRunId === runId ? 'fresh' : 'retained',
      },
      jobs: jobsByCompany.get(companyId) ?? [],
    }
  })
}

export async function readColdProgress(
  db: D1Database,
  runId: string,
  afterSequence = -1,
  limit = 25,
): Promise<ColdProgress | null> {
  assertText(runId, 'runId')
  if (!Number.isInteger(afterSequence)) throw new Error('afterSequence must be an integer')
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('limit must be an integer between 1 and 100')
  }

  const runRowPromise = db.prepare('SELECT * FROM refresh_runs WHERE id = ?').bind(runId).first<RefreshRunRow>()
  const boardRowsPromise = db
    .prepare(
      `SELECT company_id, sequence, provider, board_id, state,
              fetched_at, job_count, error_code, error_message
       FROM board_runs
       WHERE run_id = ?
         AND sequence > ?
       ORDER BY sequence
       LIMIT ?`,
    )
    .bind(runId, afterSequence, limit + 1)
    .all<ColdBoardD1Row>()
  const [runRow, result] = await Promise.all([runRowPromise, boardRowsPromise])
  if (runRow === null) return null
  const boards: ColdBoardProgress[] = []
  for (const row of result.results) {
    const state = field(row, 'state')
    if (state !== 'succeeded' && state !== 'failed') break
    if (boards.length === limit) break
    boards.push(mapColdBoard(row))
  }
  return {
    run: mapRefreshRun(runRow),
    boards,
    hasMore: boards.length < result.results.length,
  }
}

export async function readPublicationState(db: D1Database): Promise<PublicationState> {
  const row = await db
    .prepare(
      `SELECT current_kv_key, current_schema_version, current_run_id,
              generated_at, total_companies, total_jobs,
              content_generation, published_generation
       FROM publication_state
       WHERE singleton_id = 1`,
    )
    .first<PublicationStateRow>()
  if (row === null) {
    return {
      key: null,
      schemaVersion: null,
      runId: null,
      generatedAt: null,
      totalCompanies: 0,
      totalJobs: 0,
      contentGeneration: 0,
      publishedGeneration: 0,
    }
  }
  return mapPublicationState(row)
}

export async function readPublicationGenerations(
  db: D1Database,
): Promise<{ contentGeneration: number; publishedGeneration: number }> {
  const state = await readPublicationState(db)
  return {
    contentGeneration: state.contentGeneration,
    publishedGeneration: state.publishedGeneration,
  }
}

export async function commitPublication(
  db: D1Database,
  metadata: PublicationMetadata,
): Promise<boolean> {
  assertText(metadata.runId, 'metadata.runId')
  assertText(metadata.key, 'metadata.key')
  assertNonNegativeInteger(metadata.totalCompanies, 'metadata.totalCompanies')
  assertNonNegativeInteger(metadata.totalJobs, 'metadata.totalJobs')
  assertNonNegativeInteger(metadata.contentGeneration, 'metadata.contentGeneration')
  if (!Number.isInteger(metadata.schemaVersion) || metadata.schemaVersion < 1) {
    throw new Error('metadata.schemaVersion must be a positive integer')
  }
  assertTimestamp(metadata.generatedAt, 'metadata.generatedAt')

  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO publication_state (
           singleton_id, current_kv_key, current_schema_version, current_run_id,
           generated_at, total_companies, total_jobs,
           content_generation, published_generation
         )
         SELECT 1, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (
           SELECT 1
           FROM refresh_runs AS refresh
           WHERE refresh.id = ?
             AND refresh.state = 'finalizing'
             AND refresh.settled_count = refresh.expected_count
             AND ${currentSourceRunGuard('refresh')}
         )
         ON CONFLICT(singleton_id) DO UPDATE SET
           current_kv_key = excluded.current_kv_key,
           current_schema_version = excluded.current_schema_version,
           current_run_id = excluded.current_run_id,
           generated_at = excluded.generated_at,
           total_companies = excluded.total_companies,
           total_jobs = excluded.total_jobs,
           content_generation = MAX(publication_state.content_generation, excluded.content_generation),
           published_generation = CASE
             WHEN publication_state.published_generation < excluded.published_generation
             THEN excluded.published_generation
             ELSE publication_state.published_generation
           END`,
      )
      .bind(
        metadata.key,
        metadata.schemaVersion,
        metadata.runId,
        metadata.generatedAt,
        metadata.totalCompanies,
        metadata.totalJobs,
        metadata.contentGeneration,
        metadata.contentGeneration,
        metadata.runId,
      ),
    db
      .prepare(
        `UPDATE refresh_runs
         SET state = CASE WHEN failed_count = 0 THEN 'completed' ELSE 'partial' END,
             completed_at = ?,
             published_at = ?,
             publication_key = ?,
             publication_version = ?
         WHERE id = ?
           AND state = 'finalizing'
           AND settled_count = expected_count
           AND ${currentSourceRunGuard('refresh_runs')}`,
      )
      .bind(
        metadata.generatedAt,
        metadata.generatedAt,
        metadata.key,
        metadata.schemaVersion,
        metadata.runId,
      ),
  ])
  return results.at(-1)?.meta.changes === 1
}
