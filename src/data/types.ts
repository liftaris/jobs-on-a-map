export type WorkplaceType = 'onsite' | 'hybrid' | 'remote' | 'unknown'

export type JobSource = 'greenhouse' | 'ashby' | 'lever' | 'company'

export type NycBorough = 'manhattan' | 'brooklyn' | 'queens' | 'bronx' | 'staten-island'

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

export type CompanyOffice = {
  label: string
  address: string
  latitude: number
  longitude: number
}

export type Company = {
  id: string
  name: string
  domain: string
  logoPath: string
  office: CompanyOffice
}

/** Browser-direct registry shape retained until evidence-complete entries are promoted. */
export type CompanyRegistryEntry = Company & {
  board: BoardConfig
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
