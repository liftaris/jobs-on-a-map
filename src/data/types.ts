export type WorkplaceType = 'onsite' | 'hybrid' | 'remote' | 'unknown'

export type JobSource = 'greenhouse' | 'ashby' | 'lever' | 'company'

export type NycBorough = 'manhattan' | 'brooklyn' | 'queens' | 'bronx' | 'staten-island'

export type AnchorKind = 'exact' | 'borough-centroid' | 'city-centroid'

export type AnchorConfidence = 'verified' | 'corroborated' | 'likely' | 'borough' | 'city'

export type RoleFamily =
  | 'engineering'
  | 'data-ai'
  | 'infrastructure-sre-devops'
  | 'security'
  | 'it-qa'
  | 'product'
  | 'product-ux-design'
  | 'solutions-architecture-engineering'
  | 'technical-support'

export type BoardConfig =
  | { provider: 'greenhouse'; boardToken: string }
  | { provider: 'ashby'; boardName: string }
  | { provider: 'lever'; site: string }

type CompanyAnchorBase = {
  label: string
  latitude: number
  longitude: number
  evidenceDate: string
}

export type CompanyOffice = CompanyAnchorBase &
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

export type CompanyLocation =
  | { state: 'unanchored' }
  | { state: 'anchored'; office: CompanyOffice }

type CompanyBase = {
  id: string
  name: string
  domain?: string
  logoPath?: string
  officePlaceId?: string
  location: CompanyLocation
}

export type Company = CompanyBase

export type AnchoredCompany = CompanyBase & {
  location: { state: 'anchored'; office: CompanyOffice }
}

export type ExactCompanyOffice = Extract<CompanyOffice, { kind: 'exact' }>

export type ExactAnchoredCompany = CompanyBase & {
  location: { state: 'anchored'; office: ExactCompanyOffice }
}

export function isAnchoredCompany(company: Company): company is AnchoredCompany {
  return company.location.state === 'anchored'
}

export function isExactAnchoredCompany(company: Company): company is ExactAnchoredCompany {
  return isAnchoredCompany(company) && company.location.office.kind === 'exact'
}

export function companyOffice(company: AnchoredCompany): CompanyOffice {
  return company.location.office
}

export type Salary = {
  min: number
  max: number
  currency: 'USD'
  interval: 'year'
}

export type Job = {
  id: string
  companyId: string
  title: string
  locationLabel: string
  team?: string
  department?: string
  workplaceType: WorkplaceType
  salary?: Salary
  source: JobSource
  sourceUrl: string
  publishedAt?: string
  capturedAt: string
  borough?: NycBorough
  locationRuleId?: string
  locationRuleVersion?: string
  roleFamily?: RoleFamily
  roleRuleId?: string
  roleRuleVersion?: string
}

export type PublishedJob = Omit<Job, 'salary'> & {
  borough: NycBorough
  locationRuleId: string
  locationRuleVersion: string
  roleFamily: RoleFamily
  roleRuleId: string
  roleRuleVersion: string
}

export type Dataset = {
  capturedAt: string
  companies: Company[]
  jobs: Job[]
}

export type CompanyWithJobs = {
  company: Company
  jobs: Job[]
}

export type AnchoredCompanyWithJobs = {
  company: AnchoredCompany
  jobs: Job[]
}

export function isAnchoredCompanyWithJobs(
  group: CompanyWithJobs,
): group is AnchoredCompanyWithJobs {
  return isAnchoredCompany(group.company)
}
