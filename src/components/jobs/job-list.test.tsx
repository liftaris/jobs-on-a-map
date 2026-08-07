import { render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CompanyWithJobs } from '@/data/types'
import { JobList } from './job-list'

const laterGroup: CompanyWithJobs = {
  company: {
    id: 'later',
    name: 'Later Company',
    domain: 'later.example',
    logoPath: '/logos/later.svg',
    office: {
      kind: 'exact',
      confidence: 'verified',
      label: 'Later office',
      address: '10 Broadway, New York, NY 10004',
      borough: 'manhattan',
      latitude: 40.704,
      longitude: -74.012,
      evidenceDate: '2026-08-07',
    },
  },
  jobs: [
    {
      id: 'later-job',
      companyId: 'later',
      title: 'Software Engineer',
      locationLabel: 'New York, NY',
      workplaceType: 'hybrid',
      source: 'company',
      sourceUrl: 'https://later.example/jobs/software-engineer',
      capturedAt: '2026-08-07',
    },
  ],
}

const handlers = {
  onReset: vi.fn(),
  onSelectJob: vi.fn(),
  onHighlightCompany: vi.fn(),
}

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})

describe('JobList progressive focus', () => {
  it('scrolls a selected company when its envelope arrives after initial render', async () => {
    const scrollIntoView = vi.fn()
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    })
    const { rerender } = render(
      <JobList groups={[]} selectedCompanyId="later" companyFocusRevision={1} {...handlers} />,
    )
    expect(scrollIntoView).not.toHaveBeenCalled()

    rerender(
      <JobList
        groups={[laterGroup]}
        selectedCompanyId="later"
        companyFocusRevision={1}
        {...handlers}
      />,
    )

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledOnce())
  })
})
