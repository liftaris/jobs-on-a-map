import type { Company, Dataset, Job } from '@/data/types'

const FIXTURE_CAPTURED_AT = '2026-01-15'
const FIXTURE_PUBLISHED_AT = '2026-01-15T12:00:00.000Z'

const companies: Company[] = [
  {
    id: 'squarespace',
    name: 'Squarespace',
    domain: 'squarespace.example',
    logoPath: '/logos/squarespace.png',
    office: {
      label: 'Fixture office A',
      address: '225 Varick Street, New York, NY 10014',
      latitude: 40.7401,
      longitude: -73.9901,
    },
  },
  {
    id: 'algolia',
    name: 'Algolia',
    domain: 'algolia.example',
    logoPath: '/logos/algolia.png',
    office: {
      label: 'Fixture office B',
      address: '79 Fifth Avenue, New York, NY 10003',
      latitude: 40.7402,
      longitude: -73.9902,
    },
  },
  {
    id: 'klaviyo',
    name: 'Klaviyo',
    domain: 'klaviyo.example',
    logoPath: '/logos/klaviyo.png',
    office: {
      label: 'Fixture office C',
      address: '1251 Avenue of the Americas, New York, NY 10020',
      latitude: 40.741,
      longitude: -73.991,
    },
  },
  {
    id: 'mixpanel',
    name: 'Mixpanel',
    domain: 'mixpanel.example',
    logoPath: '/logos/mixpanel.png',
    office: {
      label: 'Fixture outer-borough office',
      address: '27-01 Queens Plaza North, Long Island City, NY 11101',
      latitude: 40.7493,
      longitude: -73.82,
    },
  },
]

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

const jobs: Job[] = [
  createFixtureJob('squarespace', 'software-engineer', 'Software Engineer'),
  createFixtureJob('squarespace', 'product-designer', 'Product Designer'),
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
  createFixtureJob('mixpanel', 'data-analyst', 'Data Analyst'),
]

export const testDataset: Dataset = {
  capturedAt: FIXTURE_CAPTURED_AT,
  companies,
  jobs,
}
