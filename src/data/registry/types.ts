import type { BoardConfig, NycBorough, RoleFamily } from '../types'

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

export type AnchorEvidenceKind =
  | 'office'
  | 'office-address'
  | 'headquarters'
  | 'careers'
  | 'corporate'
  | 'regulatory'
  | 'directory'
  | 'filing'
  | 'posting-location'

export type AnchorEvidence = {
  url: string
  kind: AnchorEvidenceKind
  verifiedAt: EvidenceDate
}

type ApprovedAnchorBase = {
  label: string
  latitude: number
  longitude: number
  evidence: AnchorEvidence[]
  reviewedAt: EvidenceDate
}

export type ApprovedAnchor = ApprovedAnchorBase &
  (
    | {
        kind: 'exact'
        confidence: 'verified' | 'corroborated' | 'likely'
        address: string
        borough: NycBorough
      }
    | {
        kind: 'borough-centroid'
        confidence: 'borough'
        address: null
        borough: NycBorough
      }
    | {
        kind: 'city-centroid'
        confidence: 'city'
        address: null
        borough: null
      }
  )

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

export type RepresentativeRole = {
  providerJobId: string
  title: string
  location: string
  url: string
  roleFamily: RoleFamily
  ruleId: string
  ruleVersion: string
}

export type ApprovedEmployer = {
  sequence: number
  id: string
  name: string
  domain: string
  evidenceDomains?: string[]
  logo?: LogoEvidence
  anchor: ApprovedAnchor
  board: ApprovedBoardConfig
  representativeRole: RepresentativeRole
  locationOverrides?: LocationOverride[]
  roleOverrides?: RoleOverride[]
}
