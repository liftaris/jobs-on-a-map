const PLACE_RUN_TRIGGERS = ['scheduled', 'manual', 'test'] as const
const PLACE_QUERY_VARIANTS = ['office', 'corporate-office'] as const
const PLACE_RUN_STATES = ['running', 'selected', 'completed', 'stale', 'failed'] as const
const PLACE_RUN_OUTCOMES = [
  'selected',
  'no-selection',
  'provider-unavailable',
  'budget-exhausted',
  'stale-registry',
] as const
const COMPLETED_PLACE_RUN_OUTCOMES = ['no-selection', 'budget-exhausted'] as const
const CENTROID_ANCHOR_KINDS = ['borough-centroid', 'city-centroid'] as const
const DAY_MILLISECONDS = 24 * 60 * 60 * 1_000
const NO_SELECTION_COOLDOWN_MILLISECONDS = 30 * DAY_MILLISECONDS
const PROVIDER_COOLDOWN_MILLISECONDS = DAY_MILLISECONDS
const RECHECK_MONTHS = 11
const DAILY_RUN_LIMIT = 4
const ELIGIBILITY_PAGE_SIZE = 600
const MAX_REGISTRY_SCAN_ATTEMPTS = 2
const ISO_UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const ERROR_CODE = /^[a-z0-9-]{1,128}$/

const REGISTRY_CANDIDATE_PREDICATE = `
  candidate.anchor_kind IN ('borough-centroid', 'city-centroid')
  AND length(candidate.company_id) BETWEEN 1 AND 128
  AND length(candidate.registry_version) BETWEEN 1 AND 128`

const RESERVATION_GUARDS_PREDICATE = `
  NOT EXISTS (
    SELECT 1 FROM office_place_active_lease AS active_lease
    WHERE active_lease.singleton_id = 1
      AND active_lease.expires_at > ?
  )
  AND NOT EXISTS (
    SELECT 1 FROM office_place_runs AS cooldown
    WHERE cooldown.company_id = candidate.company_id
      AND cooldown.next_eligible_at IS NOT NULL
      AND cooldown.next_eligible_at > ?
  )
  AND (
    SELECT COUNT(*) FROM office_place_admissions AS admitted
    WHERE admitted.admitted_day = ?
  ) < ${DAILY_RUN_LIMIT}`

export type PlaceRunTrigger = (typeof PLACE_RUN_TRIGGERS)[number]
export type PlaceQueryVariant = (typeof PLACE_QUERY_VARIANTS)[number]
export type PlaceRunState = (typeof PLACE_RUN_STATES)[number]
export type PlaceRunOutcome = (typeof PLACE_RUN_OUTCOMES)[number]
type CompletedPlaceRunOutcome = (typeof COMPLETED_PLACE_RUN_OUTCOMES)[number]

type CentroidAnchorKind = (typeof CENTROID_ANCHOR_KINDS)[number]

type AnchorSnapshot = {
  companyId: string
  registryVersion: string
  anchorKind: CentroidAnchorKind
  anchorConfidence: string
  anchorLabel: string
  anchorAddress: string | null
  anchorBorough: string | null
  anchorLatitude: number
  anchorLongitude: number
  anchorEvidenceJson: string
  anchorReviewedAt: string
}

type AttemptMetadata = {
  queryVariant: PlaceQueryVariant
  attemptCount: number
}

type ActivePlaceCandidate = ActivePlaceId & {
  currentAnchor: AnchorSnapshot
}

type ReservationState = {
  registryVersion: string
  baselineAnchorFingerprint: string
  nextRecheckAt: string
}

type ReservationCandidate = {
  currentAnchor: AnchorSnapshot
  state: ReservationState | null
  sequence: number
  effectiveDue: string
}

type EligibleAnchor = {
  snapshot: AnchorSnapshot
  fingerprint: string
  effectiveDue: string
  sequence: number
}

export type PlaceRun = {
  id: string
  companyId: string
  trigger: PlaceRunTrigger
  registryVersion: string
  baselineAnchorFingerprint: string
  queryVariant: PlaceQueryVariant | null
  state: PlaceRunState
  outcome: PlaceRunOutcome | null
  selectedPlaceId: string | null
  attemptCount: number
  startedAt: string
  completedAt: string | null
  nextEligibleAt: string | null
  errorCode: string | null
}

export type ActivePlaceId = {
  companyId: string
  placeId: string
  selectedRunId: string
  selectedAt: string
  registryVersion: string
  baselineAnchorFingerprint: string
  nextRecheckAt: string
}

export type ReservePlaceRunResult =
  | { status: 'reserved'; run: PlaceRun }
  | {
      status: 'not-reserved'
      reason: 'active-run' | 'daily-cap' | 'no-eligible-employer'
    }

export type CompletePlaceRunResult =
  | { status: 'selected' | 'completed' | 'stale' | 'failed'; run: PlaceRun }
  | {
      status: 'not-completed'
      reason: 'not-found' | 'not-running'
      run?: PlaceRun
    }

function field(row: Record<string, unknown>, name: string): unknown {
  return row[name]
}

function stringField(row: Record<string, unknown>, name: string): string {
  const value = field(row, name)
  if (typeof value !== 'string') throw new Error(`Expected ${name} to be a string`)
  return value
}

function nullableStringField(row: Record<string, unknown>, name: string): string | null {
  const value = field(row, name)
  if (value === null) return null
  if (typeof value !== 'string') throw new Error(`Expected ${name} to be a string or null`)
  return value
}

function numberField(row: Record<string, unknown>, name: string): number {
  const value = field(row, name)
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Expected ${name} to be a finite number`)
  }
  return value
}

function integerField(row: Record<string, unknown>, name: string): number {
  const value = numberField(row, name)
  if (!Number.isInteger(value)) throw new Error(`Expected ${name} to be an integer`)
  return value
}

function enumValue<T extends string>(
  row: Record<string, unknown>,
  name: string,
  allowed: readonly T[],
): T {
  const value = stringField(row, name)
  for (const candidate of allowed) {
    if (value === candidate) return candidate
  }
  throw new Error(`Unexpected ${name}: ${value}`)
}

function nullableEnumValue<T extends string>(
  row: Record<string, unknown>,
  name: string,
  allowed: readonly T[],
): T | null {
  const value = nullableStringField(row, name)
  if (value === null) return null
  for (const candidate of allowed) {
    if (value === candidate) return candidate
  }
  throw new Error(`Unexpected ${name}: ${value}`)
}

function mapPlaceRun(row: Record<string, unknown>): PlaceRun {
  return {
    id: stringField(row, 'id'),
    companyId: stringField(row, 'company_id'),
    trigger: enumValue(row, 'run_trigger', PLACE_RUN_TRIGGERS),
    registryVersion: stringField(row, 'registry_version'),
    baselineAnchorFingerprint: stringField(row, 'baseline_anchor_fingerprint'),
    queryVariant: nullableEnumValue(row, 'query_variant', PLACE_QUERY_VARIANTS),
    state: enumValue(row, 'state', PLACE_RUN_STATES),
    outcome: nullableEnumValue(row, 'outcome', PLACE_RUN_OUTCOMES),
    selectedPlaceId: nullableStringField(row, 'selected_place_id'),
    attemptCount: integerField(row, 'attempt_count'),
    startedAt: stringField(row, 'started_at'),
    completedAt: nullableStringField(row, 'completed_at'),
    nextEligibleAt: nullableStringField(row, 'next_eligible_at'),
    errorCode: nullableStringField(row, 'error_code'),
  }
}

function mapAnchorSnapshot(row: Record<string, unknown>): AnchorSnapshot {
  const anchorEvidenceJson = stringField(row, 'anchor_evidence_json')
  try {
    JSON.parse(anchorEvidenceJson)
  } catch {
    throw new Error('Expected anchor_evidence_json to contain valid JSON')
  }

  return {
    companyId: stringField(row, 'company_id'),
    registryVersion: stringField(row, 'registry_version'),
    anchorKind: enumValue(row, 'anchor_kind', CENTROID_ANCHOR_KINDS),
    anchorConfidence: stringField(row, 'anchor_confidence'),
    anchorLabel: stringField(row, 'anchor_label'),
    anchorAddress: nullableStringField(row, 'anchor_address'),
    anchorBorough: nullableStringField(row, 'anchor_borough'),
    anchorLatitude: numberField(row, 'anchor_latitude'),
    anchorLongitude: numberField(row, 'anchor_longitude'),
    anchorEvidenceJson,
    anchorReviewedAt: stringField(row, 'anchor_reviewed_at'),
  }
}

function mapActivePlaceCandidate(row: Record<string, unknown>): ActivePlaceCandidate {
  return {
    companyId: stringField(row, 'company_id'),
    placeId: stringField(row, 'place_id'),
    selectedRunId: stringField(row, 'selected_run_id'),
    selectedAt: stringField(row, 'selected_at'),
    registryVersion: stringField(row, 'selected_registry_version'),
    baselineAnchorFingerprint: stringField(row, 'selected_anchor_fingerprint'),
    nextRecheckAt: stringField(row, 'next_recheck_at'),
    currentAnchor: mapAnchorSnapshot(row),
  }
}

function mapReservationCandidate(row: Record<string, unknown>): ReservationCandidate {
  const currentAnchor = mapAnchorSnapshot(row)
  const sequence = integerField(row, 'sequence')
  const effectiveDue = stringField(row, 'effective_due')
  const selectedCompanyId = nullableStringField(row, 'selected_company_id')
  if (selectedCompanyId === null) {
    return { currentAnchor, state: null, sequence, effectiveDue }
  }
  if (selectedCompanyId !== currentAnchor.companyId) {
    throw new Error('Expected selected_company_id to match company_id')
  }
  return {
    currentAnchor,
    sequence,
    effectiveDue,
    state: {
      registryVersion: stringField(row, 'selected_registry_version'),
      baselineAnchorFingerprint: stringField(row, 'selected_anchor_fingerprint'),
      nextRecheckAt: stringField(row, 'selected_next_recheck_at'),
    },
  }
}

function assertText(value: string, name: string, maximum: number): void {
  if (value.length === 0 || value.length > maximum) {
    throw new Error(`${name} must contain between 1 and ${maximum} characters`)
  }
}

function assertTimestamp(value: string, name: string): void {
  if (!ISO_UTC_TIMESTAMP.test(value)) throw new Error(`${name} must be an ISO UTC timestamp`)
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== value) {
    throw new Error(`${name} must be a valid ISO UTC timestamp`)
  }
}

function assertEnum<T extends string>(value: string, name: string, allowed: readonly T[]): T {
  for (const candidate of allowed) {
    if (value === candidate) return candidate
  }
  throw new Error(`Unexpected ${name}: ${value}`)
}

function attemptMetadata(queryVariant: PlaceQueryVariant, attemptCount: number): AttemptMetadata {
  if (!Number.isSafeInteger(attemptCount) || attemptCount < 1 || attemptCount > 2) {
    throw new Error('attemptCount must be one or two')
  }
  return {
    queryVariant: assertEnum(queryVariant, 'queryVariant', PLACE_QUERY_VARIANTS),
    attemptCount,
  }
}

function addMilliseconds(timestamp: string, milliseconds: number): string {
  return new Date(Date.parse(timestamp) + milliseconds).toISOString()
}

function addUtcMonths(timestamp: string, months: number): string {
  const date = new Date(timestamp)
  const absoluteMonth = date.getUTCMonth() + months
  const year = date.getUTCFullYear() + Math.floor(absoluteMonth / 12)
  const month = absoluteMonth % 12
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  date.setUTCFullYear(year, month, Math.min(date.getUTCDate(), lastDay))
  return date.toISOString()
}

function canonicalAnchor(snapshot: AnchorSnapshot): string {
  return JSON.stringify([
    snapshot.anchorKind,
    snapshot.anchorConfidence,
    snapshot.anchorLabel,
    snapshot.anchorAddress,
    snapshot.anchorBorough,
    snapshot.anchorLatitude,
    snapshot.anchorLongitude,
    JSON.parse(snapshot.anchorEvidenceJson),
    snapshot.anchorReviewedAt,
  ])
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function readPlaceRun(db: D1Database, runId: string): Promise<PlaceRun | null> {
  const row = await db.prepare('SELECT * FROM office_place_runs WHERE id = ?').bind(runId).first()
  return row === null ? null : mapPlaceRun(row)
}

async function readCurrentAnchor(db: D1Database, companyId: string): Promise<AnchorSnapshot | null> {
  const row = await db
    .prepare(
      `SELECT
         company_id, registry_version, anchor_kind, anchor_confidence, anchor_label,
         anchor_address, anchor_borough, anchor_latitude, anchor_longitude,
         anchor_evidence_json, anchor_reviewed_at
       FROM registry_employers
       WHERE company_id = ?
         AND anchor_kind IN ('borough-centroid', 'city-centroid')`,
    )
    .bind(companyId)
    .first()
  return row === null ? null : mapAnchorSnapshot(row)
}

async function readRegistryGeneration(db: D1Database): Promise<string | null> {
  const row = await db
    .prepare('SELECT registry_version FROM registry_state WHERE singleton_id = 1')
    .first()
  return row === null ? null : stringField(row, 'registry_version')
}

function precedesEligibleAnchor(candidate: EligibleAnchor, current: EligibleAnchor): boolean {
  if (candidate.effectiveDue !== current.effectiveDue) {
    return candidate.effectiveDue < current.effectiveDue
  }
  if (candidate.sequence !== current.sequence) return candidate.sequence < current.sequence
  return candidate.snapshot.companyId < current.snapshot.companyId
}

async function scanEligibleAnchorGeneration(
  db: D1Database,
  registryGeneration: string,
  now: string,
  admittedDay: string,
): Promise<EligibleAnchor | null> {
  let cursorSequence = 0
  let cursorCompanyId = ''
  let best: EligibleAnchor | null = null

  while (true) {
    const result = await db
      .prepare(
        `SELECT
           candidate.company_id, candidate.registry_version, candidate.sequence,
           candidate.anchor_kind, candidate.anchor_confidence, candidate.anchor_label,
           candidate.anchor_address, candidate.anchor_borough, candidate.anchor_latitude,
           candidate.anchor_longitude, candidate.anchor_evidence_json, candidate.anchor_reviewed_at,
           place_state.company_id AS selected_company_id,
           place_state.registry_version AS selected_registry_version,
           place_state.baseline_anchor_fingerprint AS selected_anchor_fingerprint,
           place_state.next_recheck_at AS selected_next_recheck_at,
           CASE
             WHEN place_state.company_id IS NOT NULL THEN place_state.next_recheck_at
             ELSE COALESCE(
               (
                 SELECT MAX(history.next_eligible_at)
                 FROM office_place_runs AS history
                 WHERE history.company_id = candidate.company_id
               ),
               '0000-01-01T00:00:00.000Z'
             )
           END AS effective_due
         FROM registry_employers AS candidate
         LEFT JOIN registry_place_state AS place_state
           ON place_state.company_id = candidate.company_id
         WHERE ${REGISTRY_CANDIDATE_PREDICATE}
           AND candidate.registry_version = ?
           AND (place_state.company_id IS NULL OR place_state.suppressed = 0)
           AND ${RESERVATION_GUARDS_PREDICATE}
           AND (
             candidate.sequence > ? OR
             (candidate.sequence = ? AND candidate.company_id > ?)
           )
         ORDER BY candidate.sequence, candidate.company_id
         LIMIT ${ELIGIBILITY_PAGE_SIZE + 1}`,
      )
      .bind(
        registryGeneration,
        now,
        now,
        admittedDay,
        cursorSequence,
        cursorSequence,
        cursorCompanyId,
      )
      .all()

    const page = result.results.slice(0, ELIGIBILITY_PAGE_SIZE)
    let lastProcessed: ReservationCandidate | null = null
    for (const row of page) {
      const candidate = mapReservationCandidate(row)
      lastProcessed = candidate
      const fingerprint = await sha256(canonicalAnchor(candidate.currentAnchor))
      const state = candidate.state
      if (
        state !== null &&
        state.nextRecheckAt > now &&
        state.registryVersion === candidate.currentAnchor.registryVersion &&
        state.baselineAnchorFingerprint === fingerprint
      ) {
        continue
      }

      const eligible: EligibleAnchor = {
        snapshot: candidate.currentAnchor,
        fingerprint,
        effectiveDue: candidate.effectiveDue,
        sequence: candidate.sequence,
      }
      if (best === null || precedesEligibleAnchor(eligible, best)) best = eligible
    }

    if (result.results.length <= ELIGIBILITY_PAGE_SIZE) return best
    if (lastProcessed === null) throw new Error('Expected a full candidate page before advancing')
    cursorSequence = lastProcessed.sequence
    cursorCompanyId = lastProcessed.currentAnchor.companyId
  }
}

async function readEligibleAnchor(
  db: D1Database,
  now: string,
  admittedDay: string,
): Promise<EligibleAnchor | null> {
  for (let attempt = 0; attempt < MAX_REGISTRY_SCAN_ATTEMPTS; attempt += 1) {
    const registryGeneration = await readRegistryGeneration(db)
    if (registryGeneration === null) return null
    const eligible = await scanEligibleAnchorGeneration(db, registryGeneration, now, admittedDay)
    if ((await readRegistryGeneration(db)) === registryGeneration) return eligible
  }
  return null
}

async function noReservationReason(
  db: D1Database,
  now: string,
  admittedDay: string,
): Promise<Exclude<ReservePlaceRunResult, { status: 'reserved' }>> {
  const active = await db
    .prepare(
      `SELECT 1 AS present
       FROM office_place_active_lease
       WHERE singleton_id = 1 AND expires_at > ?
       LIMIT 1`,
    )
    .bind(now)
    .first()
  if (active !== null) return { status: 'not-reserved', reason: 'active-run' }

  const admitted = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM office_place_admissions
       WHERE admitted_day = ?`,
    )
    .bind(admittedDay)
    .first('count')
  if (typeof admitted !== 'number') throw new Error('Expected admitted run count to be a number')
  if (admitted >= DAILY_RUN_LIMIT) return { status: 'not-reserved', reason: 'daily-cap' }
  return { status: 'not-reserved', reason: 'no-eligible-employer' }
}

function notCompleted(run: PlaceRun | null): CompletePlaceRunResult {
  return run === null
    ? { status: 'not-completed', reason: 'not-found' }
    : { status: 'not-completed', reason: 'not-running', run }
}

async function notCompletedWithMissingRunLeaseRelease(
  db: D1Database,
  runId: string,
  run: PlaceRun | null,
): Promise<CompletePlaceRunResult> {
  if (run === null) {
    await db.prepare('DELETE FROM office_place_active_lease WHERE run_id = ?').bind(runId).run()
  }
  return notCompleted(run)
}

export async function reserveNextPlaceRun(
  db: D1Database,
  trigger: PlaceRunTrigger,
  now = new Date().toISOString(),
  createId = (): string => crypto.randomUUID(),
): Promise<ReservePlaceRunResult> {
  assertEnum(trigger, 'trigger', PLACE_RUN_TRIGGERS)
  assertTimestamp(now, 'now')
  const admittedDay = now.slice(0, 10)
  const eligible = await readEligibleAnchor(db, now, admittedDay)
  if (eligible === null) return noReservationReason(db, now, admittedDay)
  const { snapshot: candidate, fingerprint } = eligible

  const runId = createId()
  assertText(runId, 'run id', 128)

  try {
    const inserted = await db
      .prepare(
        `INSERT INTO office_place_runs (
           id, company_id, run_trigger, registry_version, baseline_anchor_fingerprint,
           query_variant, state, outcome, selected_place_id, attempt_count, started_at,
           completed_at, next_eligible_at, error_code
         )
         SELECT
           ?, candidate.company_id, ?, candidate.registry_version, ?, NULL, 'running',
           NULL, NULL, 0, ?, NULL, NULL, NULL
         FROM registry_employers AS candidate
         LEFT JOIN registry_place_state AS place_state
           ON place_state.company_id = candidate.company_id
         WHERE ${REGISTRY_CANDIDATE_PREDICATE}
           AND (
             place_state.company_id IS NULL OR
             (
               place_state.suppressed = 0 AND
               (
                 place_state.next_recheck_at <= ? OR
                 place_state.registry_version <> candidate.registry_version OR
                 place_state.baseline_anchor_fingerprint <> ?
               )
             )
           )
           AND ${RESERVATION_GUARDS_PREDICATE}
           AND candidate.company_id = ?
           AND candidate.registry_version = ?
           AND candidate.anchor_kind = ?
           AND candidate.anchor_confidence = ?
           AND candidate.anchor_label = ?
           AND candidate.anchor_address IS ?
           AND candidate.anchor_borough IS ?
           AND candidate.anchor_latitude = ?
           AND candidate.anchor_longitude = ?
           AND candidate.anchor_evidence_json = ?
           AND candidate.anchor_reviewed_at = ?`,
      )
      .bind(
        runId,
        trigger,
        fingerprint,
        now,
        now,
        fingerprint,
        now,
        now,
        admittedDay,
        candidate.companyId,
        candidate.registryVersion,
        candidate.anchorKind,
        candidate.anchorConfidence,
        candidate.anchorLabel,
        candidate.anchorAddress,
        candidate.anchorBorough,
        candidate.anchorLatitude,
        candidate.anchorLongitude,
        candidate.anchorEvidenceJson,
        candidate.anchorReviewedAt,
      )
      .run()

    if (inserted.meta.changes === 0) return noReservationReason(db, now, admittedDay)
  } catch (error) {
    const active = await db
      .prepare(
        `SELECT 1 AS present
         FROM office_place_active_lease
         WHERE singleton_id = 1 AND expires_at > ?
         LIMIT 1`,
      )
      .bind(now)
      .first()
    if (active !== null) return { status: 'not-reserved', reason: 'active-run' }
    throw error
  }

  const run = await readPlaceRun(db, runId)
  if (run === null) throw new Error(`Place run ${runId} was not created`)
  return { status: 'reserved', run }
}

async function markRunStaleWithoutCurrentAnchor(
  db: D1Database,
  runId: string,
  now: string,
  attempt: AttemptMetadata,
): Promise<number> {
  const result = await db
    .prepare(
      `UPDATE office_place_runs
       SET state = 'stale',
           outcome = 'stale-registry',
           selected_place_id = NULL,
           query_variant = ?,
           attempt_count = ?,
           completed_at = ?,
           next_eligible_at = ?,
           error_code = NULL
       WHERE id = ?
         AND state = 'running'
         AND NOT EXISTS (
           SELECT 1 FROM registry_employers AS current
           WHERE current.company_id = office_place_runs.company_id
             AND current.anchor_kind IN ('borough-centroid', 'city-centroid')
         )`,
    )
    .bind(attempt.queryVariant, attempt.attemptCount, now, now, runId)
    .run()
  return result.meta.changes
}

export async function completePlaceRunWithSelection(
  db: D1Database,
  runId: string,
  placeId: string,
  now = new Date().toISOString(),
  queryVariant: PlaceQueryVariant = 'office',
  attemptCount = 1,
): Promise<CompletePlaceRunResult> {
  assertText(runId, 'runId', 128)
  assertText(placeId, 'placeId', 255)
  assertTimestamp(now, 'now')
  const attempt = attemptMetadata(queryVariant, attemptCount)
  const existing = await readPlaceRun(db, runId)
  if (existing === null || existing.state !== 'running') {
    return notCompletedWithMissingRunLeaseRelease(db, runId, existing)
  }

  const current = await readCurrentAnchor(db, existing.companyId)
  let transitionChanges = 0
  if (current === null) {
    transitionChanges = await markRunStaleWithoutCurrentAnchor(db, runId, now, attempt)
  } else {
    const currentFingerprint = await sha256(canonicalAnchor(current))
    const nextRecheckAt = addUtcMonths(now, RECHECK_MONTHS)
    const results = await db.batch([
      db
        .prepare(
          `INSERT INTO registry_place_state (
             company_id, place_id, selected_run_id, selected_at, registry_version,
             baseline_anchor_fingerprint, next_recheck_at, suppressed, updated_at
           )
           SELECT
             run.company_id, ?, run.id, ?, run.registry_version,
             run.baseline_anchor_fingerprint, ?, 0, ?
           FROM office_place_runs AS run
           JOIN registry_employers AS current ON current.company_id = run.company_id
           WHERE run.id = ?
             AND run.state = 'running'
             AND run.registry_version = current.registry_version
             AND run.baseline_anchor_fingerprint = ?
             AND current.registry_version = ?
             AND current.anchor_kind = ?
             AND current.anchor_confidence = ?
             AND current.anchor_label = ?
             AND current.anchor_address IS ?
             AND current.anchor_borough IS ?
             AND current.anchor_latitude = ?
             AND current.anchor_longitude = ?
             AND current.anchor_evidence_json = ?
             AND current.anchor_reviewed_at = ?
           ON CONFLICT(company_id) DO UPDATE SET
             place_id = excluded.place_id,
             selected_run_id = excluded.selected_run_id,
             selected_at = excluded.selected_at,
             registry_version = excluded.registry_version,
             baseline_anchor_fingerprint = excluded.baseline_anchor_fingerprint,
             next_recheck_at = excluded.next_recheck_at,
             updated_at = excluded.updated_at`,
        )
        .bind(
          placeId,
          now,
          nextRecheckAt,
          now,
          runId,
          currentFingerprint,
          current.registryVersion,
          current.anchorKind,
          current.anchorConfidence,
          current.anchorLabel,
          current.anchorAddress,
          current.anchorBorough,
          current.anchorLatitude,
          current.anchorLongitude,
          current.anchorEvidenceJson,
          current.anchorReviewedAt,
        ),
      db
        .prepare(
          `UPDATE office_place_runs
           SET state = CASE
                 WHEN EXISTS (
                   SELECT 1 FROM registry_place_state AS selected
                   WHERE selected.selected_run_id = office_place_runs.id
                 ) THEN 'selected'
                 ELSE 'stale'
               END,
               outcome = CASE
                 WHEN EXISTS (
                   SELECT 1 FROM registry_place_state AS selected
                   WHERE selected.selected_run_id = office_place_runs.id
                 ) THEN 'selected'
                 ELSE 'stale-registry'
               END,
               selected_place_id = (
                 SELECT selected.place_id
                 FROM registry_place_state AS selected
                 WHERE selected.selected_run_id = office_place_runs.id
               ),
               query_variant = ?,
               attempt_count = ?,
               completed_at = ?,
               next_eligible_at = CASE
                 WHEN EXISTS (
                   SELECT 1 FROM registry_place_state AS selected
                   WHERE selected.selected_run_id = office_place_runs.id
                 ) THEN NULL
                 ELSE ?
               END,
               error_code = NULL
           WHERE id = ? AND state = 'running'`,
        )
        .bind(attempt.queryVariant, attempt.attemptCount, now, now, runId),
    ])
    transitionChanges = results.at(-1)?.meta.changes ?? 0
  }

  const completed = await readPlaceRun(db, runId)
  if (transitionChanges === 0 || completed === null) {
    return notCompletedWithMissingRunLeaseRelease(db, runId, completed)
  }
  if (completed.state === 'selected' && completed.selectedPlaceId === placeId) {
    return { status: 'selected', run: completed }
  }
  if (completed.state === 'stale') return { status: 'stale', run: completed }
  return notCompleted(completed)
}

async function completePlaceRun(
  db: D1Database,
  runId: string,
  outcome: CompletedPlaceRunOutcome,
  now: string,
  queryVariant: PlaceQueryVariant,
  attemptCount: number,
): Promise<CompletePlaceRunResult> {
  assertText(runId, 'runId', 128)
  assertTimestamp(now, 'now')
  const completedOutcome = assertEnum(outcome, 'outcome', COMPLETED_PLACE_RUN_OUTCOMES)
  const attempt = attemptMetadata(queryVariant, attemptCount)
  const nextEligibleAt = addMilliseconds(now, NO_SELECTION_COOLDOWN_MILLISECONDS)
  const result = await db
    .prepare(
      `UPDATE office_place_runs
       SET state = 'completed',
           outcome = ?,
           selected_place_id = NULL,
           query_variant = ?,
           attempt_count = ?,
           completed_at = ?,
           next_eligible_at = ?,
           error_code = NULL
       WHERE id = ? AND state = 'running'`,
    )
    .bind(completedOutcome, attempt.queryVariant, attempt.attemptCount, now, nextEligibleAt, runId)
    .run()

  const completed = await readPlaceRun(db, runId)
  if (result.meta.changes === 0 || completed === null) {
    return notCompletedWithMissingRunLeaseRelease(db, runId, completed)
  }
  return { status: 'completed', run: completed }
}

export async function completePlaceRunWithoutSelection(
  db: D1Database,
  runId: string,
  now = new Date().toISOString(),
  queryVariant: PlaceQueryVariant = 'office',
  attemptCount = 1,
): Promise<CompletePlaceRunResult> {
  return completePlaceRun(db, runId, 'no-selection', now, queryVariant, attemptCount)
}

export async function completePlaceRunForBudgetExhaustion(
  db: D1Database,
  runId: string,
  now = new Date().toISOString(),
  queryVariant: PlaceQueryVariant = 'office',
  attemptCount = 1,
): Promise<CompletePlaceRunResult> {
  return completePlaceRun(db, runId, 'budget-exhausted', now, queryVariant, attemptCount)
}

export async function failPlaceRun(
  db: D1Database,
  runId: string,
  errorCode: string,
  now = new Date().toISOString(),
  queryVariant: PlaceQueryVariant = 'office',
  attemptCount = 1,
): Promise<CompletePlaceRunResult> {
  assertText(runId, 'runId', 128)
  if (!ERROR_CODE.test(errorCode)) {
    throw new Error('errorCode must be a sanitized lowercase code of at most 128 characters')
  }
  assertTimestamp(now, 'now')
  const attempt = attemptMetadata(queryVariant, attemptCount)
  const nextEligibleAt = addMilliseconds(now, PROVIDER_COOLDOWN_MILLISECONDS)
  const result = await db
    .prepare(
      `UPDATE office_place_runs
       SET state = 'failed',
           outcome = 'provider-unavailable',
           selected_place_id = NULL,
           query_variant = ?,
           attempt_count = ?,
           completed_at = ?,
           next_eligible_at = ?,
           error_code = ?
       WHERE id = ? AND state = 'running'`,
    )
    .bind(attempt.queryVariant, attempt.attemptCount, now, nextEligibleAt, errorCode, runId)
    .run()

  const completed = await readPlaceRun(db, runId)
  if (result.meta.changes === 0 || completed === null) {
    return notCompletedWithMissingRunLeaseRelease(db, runId, completed)
  }
  return { status: 'failed', run: completed }
}

export type PlacePublicationGeneration = {
  generation: number
  publishedGeneration: number
  pending: boolean
}

export async function readPlacePublicationGeneration(
  db: D1Database,
): Promise<PlacePublicationGeneration> {
  const row = await db
    .prepare(
      `SELECT generation, published_generation
       FROM office_place_state_generation
       WHERE singleton_id = 1`,
    )
    .first<{ generation: number; published_generation: number }>()
  if (
    row === null ||
    !Number.isSafeInteger(row.generation) ||
    row.generation < 0 ||
    !Number.isSafeInteger(row.published_generation) ||
    row.published_generation < 0
  ) {
    throw new Error('Expected non-negative Place-state publication generations')
  }
  return {
    generation: row.generation,
    publishedGeneration: row.published_generation,
    pending: row.generation > row.published_generation,
  }
}

export async function readPlaceStateGeneration(db: D1Database): Promise<number> {
  return (await readPlacePublicationGeneration(db)).generation
}

export async function readActivePlaceIds(db: D1Database): Promise<ActivePlaceId[]> {
  const result = await db
    .prepare(
      `SELECT
         registry.company_id,
         registry.registry_version,
         registry.anchor_kind,
         registry.anchor_confidence,
         registry.anchor_label,
         registry.anchor_address,
         registry.anchor_borough,
         registry.anchor_latitude,
         registry.anchor_longitude,
         registry.anchor_evidence_json,
         registry.anchor_reviewed_at,
         place_state.place_id,
         place_state.selected_run_id,
         place_state.selected_at,
         place_state.registry_version AS selected_registry_version,
         place_state.baseline_anchor_fingerprint AS selected_anchor_fingerprint,
         place_state.next_recheck_at
       FROM registry_place_state AS place_state
       JOIN registry_employers AS registry ON registry.company_id = place_state.company_id
       WHERE place_state.suppressed = 0
         AND place_state.registry_version = registry.registry_version
         AND registry.anchor_kind IN ('borough-centroid', 'city-centroid')
       ORDER BY registry.sequence, place_state.company_id`,
    )
    .all()

  const checked = await Promise.all(
    result.results.map(async (row) => {
      const candidate = mapActivePlaceCandidate(row)
      return {
        candidate,
        currentFingerprint: await sha256(canonicalAnchor(candidate.currentAnchor)),
      }
    }),
  )

  const active: ActivePlaceId[] = []
  for (const { candidate, currentFingerprint } of checked) {
    if (candidate.baselineAnchorFingerprint !== currentFingerprint) continue
    active.push({
      companyId: candidate.companyId,
      placeId: candidate.placeId,
      selectedRunId: candidate.selectedRunId,
      selectedAt: candidate.selectedAt,
      registryVersion: candidate.registryVersion,
      baselineAnchorFingerprint: candidate.baselineAnchorFingerprint,
      nextRecheckAt: candidate.nextRecheckAt,
    })
  }
  return active
}
