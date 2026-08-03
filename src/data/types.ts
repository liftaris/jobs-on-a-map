export type WorkplaceType = 'onsite' | 'hybrid' | 'remote' | 'unknown'

export type JobSource = 'greenhouse' | 'ashby' | 'lever' | 'company'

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
  workplaceType: WorkplaceType
  salary?: Salary
  source: JobSource
  sourceUrl: string
  publishedAt?: string
  capturedAt: string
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
