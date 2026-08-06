import { companyRegistry } from '@/data/company-registry'
import type { Company, Dataset, Job } from '@/data/types'

const FIXTURE_CAPTURED_AT = '2026-01-15'
const FIXTURE_PUBLISHED_AT = '2026-01-15T12:00:00.000Z'

function createFixtureJob(companyId: string, fixtureJobId: string, title: string): Job {
  return {
    id: `${companyId}-${fixtureJobId}`,
    companyId,
    title,
    locationLabel: 'New York, NY',
    workplaceType: 'unknown',
    source: 'greenhouse',
    sourceUrl: `https://example.test/jobs/${companyId}/${fixtureJobId}`,
    publishedAt: FIXTURE_PUBLISHED_AT,
    capturedAt: FIXTURE_CAPTURED_AT,
  }
}

const companies: Company[] = companyRegistry.map(({ id, name, domain, logoPath, office }) => ({
  id,
  name,
  domain,
  logoPath,
  office: { ...office },
}))

const jobs: Job[] = [
  createFixtureJob('squarespace', 'software-engineer', 'Software Engineer'),
  createFixtureJob('squarespace', 'product-designer', 'Product Designer'),
  createFixtureJob('cockroach-labs', 'database-engineer', 'Database Engineer'),
  createFixtureJob('yext', 'customer-success-manager', 'Customer Success Manager'),
  createFixtureJob('vts', 'account-executive', 'Account Executive'),
  createFixtureJob('seatgeek', 'product-manager', 'Product Manager'),
  createFixtureJob('triplelift', 'data-analyst', 'Data Analyst'),
  createFixtureJob('doubleverify', 'qa-specialist', 'QA Specialist'),
  createFixtureJob('maven-clinic', 'care-advocate', 'Care Advocate'),
  createFixtureJob('formation-bio', 'clinical-operations-manager', 'Clinical Operations Manager'),
  createFixtureJob('fireblocks', 'security-analyst', 'Security Analyst'),
  createFixtureJob('fanatics', 'merchandising-manager', 'Merchandising Manager'),
  createFixtureJob('glossier', 'brand-designer', 'Brand Designer'),
  createFixtureJob('peloton', 'product-designer', 'Product Designer'),
  createFixtureJob('lyft', 'operations-manager', 'Operations Manager'),
  createFixtureJob('asana', 'product-manager', 'Product Manager'),
  createFixtureJob('pinterest', 'data-scientist', 'Data Scientist'),
  createFixtureJob('algolia', 'solutions-architect', 'Solutions Architect'),
  createFixtureJob(
    'klaviyo',
    'account-executive-large-enterprise',
    'Account Executive, Large Enterprise',
  ),
  createFixtureJob(
    'klaviyo',
    'account-executive-mid-enterprise',
    'Account Executive, Mid-Enterprise',
  ),
  createFixtureJob('mixpanel', 'customer-success-manager', 'Customer Success Manager'),
  createFixtureJob('komodo-health', 'data-analyst', 'Data Analyst'),
]

export const testDataset: Dataset = {
  capturedAt: FIXTURE_CAPTURED_AT,
  companies,
  jobs,
}
