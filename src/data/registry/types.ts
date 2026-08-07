import type {
  BoardConfig,
  NycBorough,
  RoleFamily,
} from '../types'

export type EvidenceDate = string

export type LogoEvidence = {
  path: string
  sourceUrl: string
  sha256: string
  mediaType: 'image/png' | 'image/x-icon'
  width: number
  height: number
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
  evidenceDomains?: string[]
  logo: LogoEvidence
  office: ApprovedOffice
  board: ApprovedBoardConfig
  locationOverrides?: LocationOverride[]
  roleOverrides?: RoleOverride[]
}
