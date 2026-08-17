import {
  researchServiceStatusSchema,
  type ResearchServiceStatus,
} from '../../research-worker/src/contracts'
import { startRefreshForPublicationDebt } from '../feed/publication-debt'
import type { RefreshRunEnvironment } from '../refresh/run'
import { geocodeOfficeAddressWithCensus } from './census-geocoder'
import {
  activateOfficeAnchorResearchRun,
  buildOfficeAnchorResearchCandidate,
  cancelOfficeAnchorResearchDispatch,
  clearOfficeAnchorGeocodeDebt,
  claimOfficeAnchorResearchDispatch,
  claimOfficeAnchorResearchDispatchForRun,
  closeOfficeAnchorResearchActivationRun,
  completeOfficeAnchorResearchPublication,
  completeOfficeAnchorResearchDispatch,
  enrichOfficeAnchorResearchPlacement,
  finalizeOfficeAnchorResearchCleanup,
  listDueOfficeAnchorGeocodeDebt,
  readOfficeAnchorResearchRun,
  readStoredOfficeAnchorProposal,
  recordOfficeAnchorGeocodeRetryDebt,
  releaseOfficeAnchorResearchDispatch,
  reserveOfficeAnchorResearchRun,
  stageOfficeAnchorResearchTerminal,
  storeOfficeAnchorResearchCandidate,
} from './repository'
import type {
  OfficeAnchorResearchReservation,
  OfficeAnchorResearchRun,
  OfficeAnchorResearchService,
} from './contracts'

export type OfficeAnchorResearchEnvironment = {
  DB: D1Database
  OFFICE_ANCHOR_RESEARCH: OfficeAnchorResearchService
} & Partial<RefreshRunEnvironment>

function hasRefreshRunEnvironment(
  environment: OfficeAnchorResearchEnvironment,
): environment is OfficeAnchorResearchEnvironment & RefreshRunEnvironment {
  return environment.JOB_REFRESH_QUEUE !== undefined
}

type StartOptions = {
  companyId?: string
  now?: string
  createRunId?: () => string
  createDispatchToken?: () => string
}

export type OfficeAnchorResearchStartResult =
  | OfficeAnchorResearchReservation
  | { status: 'dispatched'; run: OfficeAnchorResearchRun }

function nowIso(): string {
  return new Date().toISOString()
}

async function readResearchServiceStatus(
  environment: OfficeAnchorResearchEnvironment,
  runId: string,
): Promise<ResearchServiceStatus> {
  return researchServiceStatusSchema.parse(
    await environment.OFFICE_ANCHOR_RESEARCH.getResearchStatus(runId),
  )
}

async function cleanupForTerminal(
  environment: OfficeAnchorResearchEnvironment,
  runId: string,
): Promise<boolean> {
  try {
    const cleanup = await environment.OFFICE_ANCHOR_RESEARCH.cleanupResearch(runId)
    return cleanup.verified
  } catch {
    return false
  }
}

async function applyTerminalStatus(
  environment: OfficeAnchorResearchEnvironment,
  status: ResearchServiceStatus,
  now: string,
): Promise<void> {
  if (status.state !== 'candidate' && status.state !== 'closed') return
  if (status.state === 'candidate') {
    const stored = await storeOfficeAnchorResearchCandidate(
      environment.DB,
      status.runId,
      status.proposal,
      status.evidence,
      now,
    )
    if (stored === 'missing-run') return
  } else {
    await stageOfficeAnchorResearchTerminal(
      environment.DB,
      status.runId,
      status.terminalCode,
      status.reasonCode ?? null,
      now,
    )
  }
  const cleanupVerified = await cleanupForTerminal(environment, status.runId)
  if (cleanupVerified) {
    if (await finalizeOfficeAnchorResearchCleanup(environment.DB, status.runId, now)) {
      await advanceActivatedOfficeAnchorResearch(environment, status.runId, now)
    }
  }
}

async function advanceActivatedOfficeAnchorResearch(
  environment: OfficeAnchorResearchEnvironment,
  runId: string,
  now: string,
): Promise<boolean> {
  const run = await readOfficeAnchorResearchRun(environment.DB, runId)
  if (run === null) return false
  if (run.state === 'activation-pending') {
    const proposal = await readStoredOfficeAnchorProposal(environment.DB, runId)
    if (proposal === null) {
      return closeOfficeAnchorResearchActivationRun(environment.DB, runId, 'stale-company', now)
    }
    const activation = await activateOfficeAnchorResearchRun(environment.DB, runId, now)
    if (activation.status === 'stale-company' || activation.status === 'missing-run') return true
    if (activation.status === 'missing-proposal') {
      return closeOfficeAnchorResearchActivationRun(environment.DB, runId, 'stale-company', now)
    }
    if (hasRefreshRunEnvironment(environment)) {
      await startRefreshForPublicationDebt(environment, 'request')
    }
    await tryGeocodeOfficeAnchor(environment, runId, proposal.address, now)
    return true
  }
  if (run.state === 'publication-pending') {
    const completion = await completeOfficeAnchorResearchPublication(environment.DB, runId, now)
    if (completion === 'completed') return true
    if (hasRefreshRunEnvironment(environment)) {
      await startRefreshForPublicationDebt(environment, 'request')
    }
    return false
  }
  return false
}

async function tryGeocodeOfficeAnchor(
  environment: OfficeAnchorResearchEnvironment,
  runId: string,
  address: string,
  now: string,
): Promise<boolean> {
  const geocode = await geocodeOfficeAddressWithCensus(address)
  if (geocode.status === 'retryable') {
    await recordOfficeAnchorGeocodeRetryDebt(environment.DB, runId, geocode.code, now)
    return false
  }
  if (geocode.status === 'rejected') {
    await clearOfficeAnchorGeocodeDebt(environment.DB, runId)
    return true
  }

  const placement = await enrichOfficeAnchorResearchPlacement(environment.DB, runId, {
    ...geocode.placement,
    audit: geocode.audit,
  }, now)
  if (placement.status === 'placed' && hasRefreshRunEnvironment(environment)) {
    await startRefreshForPublicationDebt(environment, 'request')
  }
  return placement.status === 'placed' || placement.status === 'already-placed'
}

export async function reconcileOfficeAnchorResearchRun(
  environment: OfficeAnchorResearchEnvironment,
  runId: string,
  now = nowIso(),
): Promise<boolean> {
  const run = await readOfficeAnchorResearchRun(environment.DB, runId)
  if (run === null) return false
  if (run.state === 'admitted' || run.state === 'dispatching') {
    return (await drainReservedOfficeAnchorResearchDispatch(environment, runId, { now })) !== null
  }
  if (run.state === 'cleanup-pending') {
    if (await cleanupForTerminal(environment, runId)) {
      if (!(await finalizeOfficeAnchorResearchCleanup(environment.DB, runId, now))) return false
      return advanceActivatedOfficeAnchorResearch(environment, runId, now)
    }
    return false
  }
  if (run.state === 'activation-pending' || run.state === 'publication-pending') {
    return advanceActivatedOfficeAnchorResearch(environment, runId, now)
  }
  if (run.state !== 'running') return false
  const status = await readResearchServiceStatus(environment, runId)
  if (status.state === 'candidate' || status.state === 'closed') {
    await applyTerminalStatus(environment, status, now)
    return true
  }
  return false
}

function inputForRun(candidate: Awaited<ReturnType<typeof buildOfficeAnchorResearchCandidate>>, runId: string) {
  if (candidate === null) return null
  return { ...candidate.input, caseId: runId }
}

async function terminalizeStaleBeforeStart(
  environment: OfficeAnchorResearchEnvironment,
  run: OfficeAnchorResearchRun,
  token: string,
  now: string,
): Promise<OfficeAnchorResearchRun | null> {
  await stageOfficeAnchorResearchTerminal(environment.DB, run.id, 'stale-company', null, now)
  await cancelOfficeAnchorResearchDispatch(environment.DB, run.id, token)
  const cleanupVerified = await cleanupForTerminal(environment, run.id)
  if (cleanupVerified) {
    await finalizeOfficeAnchorResearchCleanup(environment.DB, run.id, now)
  }
  return readOfficeAnchorResearchRun(environment.DB, run.id)
}

async function completeDispatchAfterStart(
  environment: OfficeAnchorResearchEnvironment,
  claim: { runId: string; token: string },
  now: string,
): Promise<void> {
  const completed = await completeOfficeAnchorResearchDispatch(
    environment.DB,
    claim.runId,
    claim.token,
    now,
  )
  if (!completed) throw new Error('Office research dispatch claim was lost')
}

async function dispatchClaimedOfficeAnchorResearchRun(
  environment: OfficeAnchorResearchEnvironment,
  claim: { runId: string; token: string },
  now: string,
): Promise<OfficeAnchorResearchRun | null> {
  const run = await readOfficeAnchorResearchRun(environment.DB, claim.runId)
  if (run === null) {
    await releaseOfficeAnchorResearchDispatch(environment.DB, claim.runId, claim.token)
    return null
  }
  const candidate = await buildOfficeAnchorResearchCandidate(environment.DB, run.companyId)
  const input = inputForRun(candidate, run.id)
  if (
    candidate === null ||
    candidate.companyRevision !== run.companyRevision ||
    candidate.inputGeneration !== run.inputGeneration ||
    candidate.inputFingerprint !== run.inputFingerprint ||
    input === null
  ) {
    return terminalizeStaleBeforeStart(environment, run, claim.token, now)
  }

  try {
    await environment.OFFICE_ANCHOR_RESEARCH.startResearch(run.id, input)
    await completeDispatchAfterStart(environment, claim, now)
    return await readOfficeAnchorResearchRun(environment.DB, run.id)
  } catch (error) {
    const status = await readResearchServiceStatus(environment, run.id).catch(() => null)
    if (status !== null && status.state !== 'unknown') {
      await completeDispatchAfterStart(environment, claim, now)
      if (status.state === 'candidate' || status.state === 'closed') {
        await applyTerminalStatus(environment, status, now)
      }
      return await readOfficeAnchorResearchRun(environment.DB, run.id)
    }
    await releaseOfficeAnchorResearchDispatch(environment.DB, claim.runId, claim.token)
    throw error
  }
}

export async function drainReservedOfficeAnchorResearchDispatch(
  environment: OfficeAnchorResearchEnvironment,
  runId: string,
  options: Pick<StartOptions, 'now' | 'createDispatchToken'> = {},
): Promise<OfficeAnchorResearchRun | null> {
  const now = options.now ?? nowIso()
  const claim = await claimOfficeAnchorResearchDispatchForRun(
    environment.DB,
    runId,
    now,
    undefined,
    options.createDispatchToken,
  )
  if (claim === null) return null
  return dispatchClaimedOfficeAnchorResearchRun(environment, claim, now)
}

export async function drainOfficeAnchorResearchDispatch(
  environment: OfficeAnchorResearchEnvironment,
  options: Pick<StartOptions, 'now' | 'createDispatchToken'> = {},
): Promise<OfficeAnchorResearchRun | null> {
  const now = options.now ?? nowIso()
  const claim = await claimOfficeAnchorResearchDispatch(
    environment.DB,
    now,
    undefined,
    options.createDispatchToken,
  )
  if (claim === null) return null
  return dispatchClaimedOfficeAnchorResearchRun(environment, claim, now)
}

export async function startOfficeAnchorResearchRun(
  environment: OfficeAnchorResearchEnvironment,
  options: StartOptions = {},
): Promise<OfficeAnchorResearchStartResult> {
  const reservation = await reserveOfficeAnchorResearchRun(environment.DB, {
    companyId: options.companyId,
    now: options.now,
    createRunId: options.createRunId,
  })
  if (reservation.status !== 'reserved') return reservation
  const run = await drainReservedOfficeAnchorResearchDispatch(environment, reservation.run.id, options)
  return run === null ? reservation : { status: 'dispatched', run }
}

export async function reconcileOfficeAnchorResearchRuns(
  environment: OfficeAnchorResearchEnvironment,
  now = nowIso(),
): Promise<number> {
  const rows = await environment.DB
    .prepare(
      `SELECT id
       FROM office_anchor_research_runs
       WHERE state IN (
         'admitted', 'dispatching', 'running', 'cleanup-pending',
         'activation-pending', 'publication-pending'
       )
       ORDER BY created_at, id
       LIMIT 10`,
    )
    .all<{ id: string }>()
  let reconciled = 0
  for (const row of rows.results) {
    try {
      if (await reconcileOfficeAnchorResearchRun(environment, row.id, now)) reconciled += 1
    } catch {
      console.error(JSON.stringify({ event: 'office-research-reconcile-failed', runId: row.id }))
    }
  }
  const geocodeDebts = await listDueOfficeAnchorGeocodeDebt(environment.DB, now)
  for (const debt of geocodeDebts) {
    try {
      if (await tryGeocodeOfficeAnchor(environment, debt.runId, debt.address, now)) reconciled += 1
    } catch {
      console.error(JSON.stringify({ event: 'office-geocode-reconcile-failed', runId: debt.runId }))
    }
  }
  return reconciled
}
