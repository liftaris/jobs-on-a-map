import type { BoardProvider, BoardSnapshot } from '../../src/data/job-boards/types'
import type {
  LocationOverride,
  RepresentativeRole,
  RoleOverride,
} from '../../src/data/company-seed/types'
import type { BoardConfig } from '../../src/data/types'
import type { RoleDecision } from '../../src/data/roles/classifier'
import type {
  JobSource,
  Company,
  CompanyOfficeAddress,
  JsonRecord,
  NycBorough,
  RoleFamily,
  WorkplaceType,
} from '../../src/data/types'

export type RuntimeCompanyStatus = 'active' | 'merged' | 'suppressed'

export type RuntimeCompany = {
  id: string
  displayName: string
  canonicalDomain: string | null
  logo: unknown | null
  status: RuntimeCompanyStatus
  firstSeenAt: string
  lastSeenAt: string
  createdByAdapter: string
  mergedIntoCompanyId: string | null
  seedSequence: number | null
  revision: number
}

export type CompanySourceAlias = {
  adapterId: string
  sourceEmployerId: string
  companyId: string
  observedName: string
  observedDomain: string | null
  firstSeenAt: string
  lastSeenAt: string
}

export type CompanySourceStatus = 'active' | 'disabled'

export type CompanySourceConfig = JsonRecord

export type CompanySource = {
  companyId: string
  adapterId: string
  sourceKey: string
  sourceConfig: CompanySourceConfig
  status: CompanySourceStatus
  firstSeenAt: string
  lastSeenAt: string
}

export type CompanyAnchor = {
  companyId: string
  kind: 'exact'
  confidenceLevel: 1 | 2 | 3
  label: string
  address: string
  borough: NycBorough | null
  latitude: number | null
  longitude: number | null
  evidence: unknown
  source: 'seed' | 'manual' | 'research'
  reviewedAt: string
}

export type RefreshSource = 'request' | 'scheduled' | 'bootstrap' | 'test'

export type RefreshRunState =
  | 'queued'
  | 'running'
  | 'finalizing'
  | 'completed'
  | 'partial'
  | 'failed'

export type RefreshRun = {
  id: string
  source: RefreshSource
  state: RefreshRunState
  expectedCount: number
  settledCount: number
  successfulCount: number
  failedCount: number
  createdAt: string
  startedAt: string | null
  completedAt: string | null
  publishedAt: string | null
  publicationKey: string | null
  publicationVersion: number | null
}

export type BoardRunClaim = {
  token: string
  leaseExpiresAt: string
}

export type BoardRunConsumerClaimOutcome =
| { status: 'claimed'; token: string; leaseExpiresAt: string }
| { status: 'busy'; leaseExpiresAt: string }
| { status: 'terminal' }
| { status: 'source-drift' }
| { status: 'missing' }

export type SourceDriftCancellationResult =
| { status: 'cancelled' }
| { status: 'terminal' }
| { status: 'missing' }

export type RefreshRunSourceStatus = {
  state: RefreshRunState
  current: boolean
}

export type RefreshRunDispatchClaim = {
  token: string
  leaseExpiresAt: string
}

export type RefreshQueueOutboxRow = {
  companyId: string
  sequence: number
  provider: BoardProvider
  boardId: string
}

export type ClassifiedJob = {
  job: BoardSnapshot['jobs'][number]
  decision: RoleDecision
}

export type SanitizedBoardError = {
  code: string
  message: string
}

export type PublicationMetadata = {
  runId: string
  key: string
  schemaVersion: number
  generatedAt: string
  totalCompanies: number
  totalJobs: number
  contentGeneration: number
}

export type PublicationState = {
  key: string | null
  schemaVersion: number | null
  runId: string | null
  generatedAt: string | null
  totalCompanies: number
  totalJobs: number
  contentGeneration: number
  publishedGeneration: number
}

export type PublishableJobRow = {
  sequence: number
  companyId: string
  id: string
  title: string
  locationLabel: string
  team: string | null
  department: string | null
  workplaceType: WorkplaceType
  source: JobSource
  sourceUrl: string
  publishedAt: string | null
  capturedAt: string
  borough: NycBorough
  locationRuleId: string
  locationRuleVersion: string
  roleFamily: RoleFamily
  roleRuleId: string
  roleRuleVersion: string
}

export type PublishedCompanyData = {
  sequence: number
  company: Company
  source: {
    provider: BoardProvider
    boardId: string
    lastGoodAt: string
    state: 'fresh' | 'retained'
  }
  jobs: PublishableJobRow[]
}

export type ColdBoardProgress = {
  companyId: string
  sequence: number
  provider: BoardProvider
  boardId: string
  state: 'succeeded' | 'failed'
  fetchedAt: string | null
  jobCount: number | null
  errorCode: string | null
  errorMessage: string | null
}

export type ColdProgress = {
  run: RefreshRun
  boards: ColdBoardProgress[]
  hasMore: boolean
}

export type RuntimeBoardConfig = BoardConfig & {
  sourceUrl: string
  verifiedAt: string
}

export type CompanySourceSnapshot = {
  sequence: number
  id: string
  name: string
  domain: string
  logo?: { path: string }
  companyRevision: number
  sourceRevision: number
  board: RuntimeBoardConfig
  representativeRole?: RepresentativeRole
  locationOverrides: LocationOverride[]
  roleOverrides: RoleOverride[]
  anchor?: CompanyOfficeAddress
}
