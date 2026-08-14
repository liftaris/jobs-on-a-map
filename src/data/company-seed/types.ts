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

export type AnchorEvidence = {
  url: string
  kind: AnchorEvidenceKind
  verifiedAt: EvidenceDate
}

export type ExactSeedAnchor = {
  kind: 'exact'
  confidence: 'verified' | 'corroborated' | 'likely'
  label: string
  address: string
  borough: NycBorough
  latitude: number
  longitude: number
  evidence: AnchorEvidence[]
  reviewedAt: EvidenceDate
}

export type SourceAlias = {
  adapterId: BoardConfig['provider']
  sourceEmployerId: string
  observedName: string
  observedDomain: string | null
}

export type CompanySourceConfig = {
  representativeRole?: RepresentativeRole
  locationOverrides?: LocationOverride[]
  roleOverrides?: RoleOverride[]
}

export type SeedCompanySource = {
  provider: BoardConfig['provider']
  sourceKey: string
  sourceUrl: string
  verifiedAt: EvidenceDate
  config: CompanySourceConfig
}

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

export type SeedCompany = {
  sequence: number
  id: string
  name: string
  domain: string
  evidenceDomains?: string[]
  logo?: LogoEvidence
  aliases: SourceAlias[]
  sources: SeedCompanySource[]
  anchor?: ExactSeedAnchor
}

export type CompanySeedArtifact = {
  schemaVersion: 1
  seedVersion: string
  generatedOn: EvidenceDate
  companyCount: number
  companies: SeedCompany[]
}
