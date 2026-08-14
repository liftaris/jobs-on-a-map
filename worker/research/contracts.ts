import type {
  OfficeAnchorInput,
  OfficeAnchorProposal,
  OfficeAnchorReasonCode,
  ResearchEvidenceReference,
  ResearchServiceStatus,
  ResearchStartResult,
} from '../../research-worker/src/contracts'

export type OfficeAnchorResearchRunState =
  | 'admitted'
  | 'dispatching'
  | 'running'
  | 'cleanup-pending'
  | 'activation-pending'
  | 'publication-pending'
  | 'closed'

export type OfficeAnchorResearchTerminalCode =
  | 'no-result'
  | 'ambiguous'
  | 'blocked'
  | 'budget-exhausted'
  | 'workflow-failed'
  | 'invalid-result'
  | 'stale-company'
  | 'activated'

export type OfficeAnchorResearchRun = {
  id: string
  companyId: string
  companyRevision: number
  inputGeneration: number
  inputFingerprint: string
  state: OfficeAnchorResearchRunState
  terminalCode: OfficeAnchorResearchTerminalCode | null
  terminalReasonCode: OfficeAnchorReasonCode | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
  cleanupVerifiedAt: string | null
}

export type OfficeAnchorResearchCandidate = {
  companyId: string
  companyRevision: number
  inputGeneration: number
  input: OfficeAnchorInput
  inputFingerprint: string
}

export type OfficeAnchorResearchReservation =
  | { status: 'reserved'; run: OfficeAnchorResearchRun; candidate: OfficeAnchorResearchCandidate }
  | { status: 'no-candidate' }
  | { status: 'busy'; companyId: string; runId: string }
  | { status: 'daily-budget-exhausted' }
  | { status: 'stale-or-ineligible' }

export type OfficeAnchorResearchDispatchClaim = {
  runId: string
  token: string
  leaseExpiresAt: string
}

export type OfficeAnchorResearchService = {
  startResearch(runId: string, input: OfficeAnchorInput): Promise<ResearchStartResult>
  getResearchStatus(runId: string): Promise<ResearchServiceStatus>
  cleanupResearch(runId: string): Promise<{ runId: string; state: 'cleaned'; verified: boolean }>
}

export type PendingOfficeAnchorProposal = Extract<OfficeAnchorProposal, { status: 'candidate' }>

export type StoredOfficeAnchorProposal = {
  runId: string
  companyId: string
  address: string
  claimedConfidence: PendingOfficeAnchorProposal['claimedConfidence']
  evidence: ResearchEvidenceReference[]
}
