import type {
  BoardConfig,
  CompanyRegistryEntry,
  NycBorough,
  RoleFamily,
} from '../types'

export type EvidenceDate = string

export type LogoEvidence = {
  path: string
  sourceUrl: string
  verifiedAt: EvidenceDate
}

export type OfficeEvidenceKind = 'office' | 'headquarters' | 'careers' | 'corporate'

export type OfficeEvidence = {
  url: string
  kind: OfficeEvidenceKind
  verifiedAt: EvidenceDate
}

export type ApprovedOffice = {
  label: string
  address: string
  borough: NycBorough
  latitude: number
  longitude: number
  evidence: OfficeEvidence[]
}

type BoardReview = {
  sourceUrl: string
  verifiedAt: EvidenceDate
}

export type ApprovedBoardConfig = BoardConfig extends infer Config
  ? Config extends BoardConfig
    ? Config & BoardReview
    : never
  : never

export type LocationOverride = {
  label: string
  borough: NycBorough
  reason: string
  reviewedAt: EvidenceDate
}

type RoleOverrideBase = {
  providerJobId: string
  reason: string
  reviewedAt: EvidenceDate
}

export type RoleOverride = RoleOverrideBase &
  (
    | { decision: 'include'; roleFamily: RoleFamily }
    | { decision: 'exclude'; roleFamily?: never }
  )

export type ApprovedEmployer = {
  sequence: number
  id: string
  name: string
  domain: string
  logo: LogoEvidence
  office: ApprovedOffice
  board: ApprovedBoardConfig
  locationOverrides?: LocationOverride[]
  roleOverrides?: RoleOverride[]
}

/** Original browser-direct registry retained until evidence-complete promotion. */
export type LegacyUnapprovedEmployer = CompanyRegistryEntry
