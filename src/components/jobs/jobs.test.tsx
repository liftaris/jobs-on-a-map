import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { OfficeViewProvider } from '@/components/map/office-view-context'
import {
  isExactAnchoredCompany,
  type Company,
  type ExactAnchoredCompany,
} from '@/data/types'
import { testDataset } from '@/test/fixtures/job-dataset'
import { companyAnchorText } from '@/data/company-anchor'
import { SearchBar } from '@/components/search/search-bar'
import { DesktopJobDetailPanel } from './desktop-job-detail-panel'
import { EmptyResults } from './empty-results'
import { JobCard } from './job-card'
import { JobDetailSheet } from './job-detail-sheet'
import { JobList } from './job-list'
import { RelatedJobList } from './related-job-list'

function requireExactAnchoredCompany(
  candidate: Company | undefined,
): ExactAnchoredCompany {
  if (!candidate || !isExactAnchoredCompany(candidate)) {
    throw new Error('Expected the primary job fixture company to have an exact office anchor.')
  }
  return candidate
}

const company = requireExactAnchoredCompany(testDataset.companies[0])
const job = testDataset.jobs.find((candidate) => candidate.companyId === company.id)!
const relatedJob = testDataset.jobs.find(
  (candidate) => candidate.companyId === company.id && candidate.id !== job.id,
)!
const likelyCompany: Company = {
  ...company,
  id: 'likely-office-company',
  location: {
    state: 'anchored',
    office: {
      ...company.location.office,
      kind: 'exact',
      confidenceLevel: 1,
      address: '123 Likely Street, New York, NY 10001',
      borough: 'manhattan',
    },
  },
}

function renderJobDetails(children: ReactNode) {
  return render(<OfficeViewProvider>{children}</OfficeViewProvider>)
}

describe('job browsing components', () => {
  it('clears a keyword search', async () => {
    const user = userEvent.setup()
    const onQueryChange = vi.fn()
    render(
      <SearchBar
        query="designer"
        onQueryChange={onQueryChange}
        resultCount={12}
        companyCount={4}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(onQueryChange).toHaveBeenCalledWith('')
  })

  it('renders one named company group with a matching count and semantic job rows', () => {
    const jobs = [job, relatedJob]
    const { container } = render(
      <OfficeViewProvider>
        <JobList
          groups={[{ company, jobs }]}
          onReset={vi.fn()}
          onSelectJob={vi.fn()}
          onHighlightCompany={vi.fn()}
        />
      </OfficeViewProvider>,
    )
    const group = container.querySelector<HTMLElement>(
      `[data-company-group="${company.id}"]`,
    )!
    const jobRow = group.querySelector<HTMLElement>(`[data-job-row="${job.id}"]`)!

    expect(group).toHaveAttribute('aria-labelledby', `company-${company.id}`)
    expect(within(group).getByRole('button', { name: new RegExp(company.name) })).toBeInTheDocument()
    expect(within(group).getByText('2 jobs')).toBeInTheDocument()
    expect(within(group).getByText(companyAnchorText(company))).toBeInTheDocument()
    expect(
      within(group).getByRole('img', {
        name: `Office address confidence: ${company.location.office.confidenceLevel} of 3`,
      }),
    ).toBeInTheDocument()
    expect(group.querySelectorAll('header[data-company-header]')).toHaveLength(1)
    expect(group.querySelectorAll('[data-job-row]')).toHaveLength(2)
    expect(within(jobRow).queryByText(companyAnchorText(company))).not.toBeInTheDocument()
    expect(jobRow.tagName).toBe('ARTICLE')
  })

  it('opens details from a job row title', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    render(
      <JobCard
        job={job}
        company={company}
        onSelect={onSelect}
        onHighlight={() => undefined}
      />,
    )

    await user.click(screen.getByRole('button', { name: job.title }))
    expect(onSelect).toHaveBeenCalledWith(job)
    expect(screen.getByRole('link', { name: /job posting/i })).toHaveAttribute(
      'href',
      job.sourceUrl,
    )
  })

  it('does not render address or source-location metadata on job cards', () => {
    render(
      <JobCard
        job={job}
        company={company}
        onSelect={() => undefined}
        onHighlight={() => undefined}
      />,
    )

    expect(screen.queryByText('Office Address')).not.toBeInTheDocument()
    expect(screen.queryByText(companyAnchorText(company))).not.toBeInTheDocument()
    expect(screen.queryByText('Source location')).not.toBeInTheDocument()
    expect(screen.queryByText(job.locationLabel)).not.toBeInTheDocument()
  })

  it('keeps likely exact anchor media but no address rows on cards or details', async () => {
    const { container } = renderJobDetails(
      <>
        <JobCard
          job={job}
          company={likelyCompany}
          onSelect={() => undefined}
          onHighlight={() => undefined}
        />
        <DesktopJobDetailPanel
          job={job}
          company={likelyCompany}
          relatedJobs={[]}
          onBack={vi.fn()}
          onSelectRelatedJob={vi.fn()}
        />
        <JobDetailSheet
          job={job}
          company={likelyCompany}
          relatedJobs={[]}
          onSelectRelatedJob={vi.fn()}
          onClose={vi.fn()}
        />
      </>,
    )
    const card = container.querySelector<HTMLElement>(`[data-job-row="${job.id}"]`)!
    const desktopDetail = container.querySelector<HTMLElement>('[data-job-detail-focus]')!
    const mobileDetail = screen.getByRole('dialog')
    await Promise.all([
      within(desktopDetail).findByTestId('aerial-view-test-placeholder'),
      within(mobileDetail).findByTestId('aerial-view-test-placeholder'),
    ])

    for (const surface of [card, desktopDetail, mobileDetail]) {
      expect(within(surface).queryByText('Likely Office Address')).not.toBeInTheDocument()
      expect(within(surface).queryByText(companyAnchorText(likelyCompany))).not.toBeInTheDocument()
      expect(within(surface).queryByText('Office Address', { exact: true })).not.toBeInTheDocument()
    }
    for (const detail of [desktopDetail, mobileDetail]) {
      expect(detail.querySelectorAll('[data-office-media-root]')).toHaveLength(1)
      expect(detail.querySelectorAll('[data-aerial-view-root]')).toHaveLength(1)
      expect(detail.querySelectorAll('[data-place-photo-root]')).toHaveLength(1)
    }
  })

  it('does not render unanchored location labels on job cards', () => {
    const unanchoredCompany = testDataset.companies.find(
      (candidate) => candidate.location.state === 'unanchored',
    )!
    const unanchoredJob = testDataset.jobs.find(
      (candidate) => candidate.companyId === unanchoredCompany.id,
    )!
    const { container } = render(
      <JobCard
        job={unanchoredJob}
        company={unanchoredCompany}
        onSelect={() => undefined}
        onHighlight={() => undefined}
      />,
    )
    const card = container.querySelector<HTMLElement>(
      `[data-job-row="${unanchoredJob.id}"]`,
    )!

    expect(within(card).queryByText('Location')).not.toBeInTheDocument()
    expect(within(card).queryByText(companyAnchorText(unanchoredCompany))).not.toBeInTheDocument()
    expect(within(card).queryByText('Office Address', { exact: true })).not.toBeInTheDocument()
  })

  it('renders unanchored list and details without claiming an office', () => {
    const unanchoredCompany: Company = {
      id: 'unanchored-labs',
      name: 'Unanchored Labs',
      location: { state: 'unanchored' },
    }
    const unanchoredJob = {
      ...job,
      id: 'unanchored-labs-job',
      companyId: unanchoredCompany.id,
      title: 'Map Data Engineer',
    }
    const { container } = renderJobDetails(
      <>
        <JobList
          groups={[{ company: unanchoredCompany, jobs: [unanchoredJob] }]}
          onReset={vi.fn()}
          onSelectJob={vi.fn()}
          onHighlightCompany={vi.fn()}
        />
        <DesktopJobDetailPanel
          job={unanchoredJob}
          company={unanchoredCompany}
          relatedJobs={[]}
          onBack={vi.fn()}
          onSelectRelatedJob={vi.fn()}
        />
        <JobDetailSheet
          job={unanchoredJob}
          company={unanchoredCompany}
          relatedJobs={[]}
          onSelectRelatedJob={vi.fn()}
          onClose={vi.fn()}
        />
      </>,
    )
    const group = container.querySelector<HTMLElement>(
      `[data-company-group="${unanchoredCompany.id}"]`,
    )!
    const desktopDetail = container.querySelector<HTMLElement>('[data-job-detail-focus]')!
    const mobileDetail = screen.getByRole('dialog')

    expect(within(group).getAllByText('Map point pending').length).toBeGreaterThan(0)
    for (const surface of [desktopDetail, mobileDetail]) {
      expect(within(surface).queryByText('Map point pending')).not.toBeInTheDocument()
      expect(within(surface).queryByText('Office Address')).not.toBeInTheDocument()
      expect(within(surface).queryByText('Likely Office Address')).not.toBeInTheDocument()
    }
  })

  it('opens details when the non-interactive row surface is clicked', () => {
    const onSelect = vi.fn()
    const { container } = render(
      <JobCard
        job={job}
        company={company}
        onSelect={onSelect}
        onHighlight={() => undefined}
      />,
    )

    fireEvent.click(container.querySelector(`[data-job-row="${job.id}"]`)!)
    expect(onSelect).toHaveBeenCalledWith(job)
  })

  it('keeps canonical links isolated from row detail selection', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    render(
      <JobCard
        job={job}
        company={company}
        onSelect={onSelect}
        onHighlight={() => undefined}
      />,
    )

    await user.click(screen.getByRole('link', { name: /job posting/i }))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('keeps a keyboard-owned row highlight when the pointer leaves', () => {
    const onHighlight = vi.fn()
    const { container } = render(
      <JobCard
        job={job}
        company={company}
        onSelect={() => undefined}
        onHighlight={onHighlight}
      />,
    )
    const row = container.querySelector<HTMLElement>(`[data-job-row="${job.id}"]`)!
    const title = screen.getByRole('button', { name: job.title })

    title.focus()
    fireEvent.pointerEnter(row)
    fireEvent.pointerLeave(row)

    expect(onHighlight).toHaveBeenLastCalledWith(company.id)
    title.blur()
    expect(onHighlight).toHaveBeenLastCalledWith(undefined)
  })

  it('keeps mobile details to identity, useful data, actions, and related jobs', () => {
    renderJobDetails(
      <JobDetailSheet
        job={job}
        company={company}
        relatedJobs={[]}
        onSelectRelatedJob={() => undefined}
        onClose={() => undefined}
      />,
    )
    const dialog = screen.getByRole('dialog')

    expect(within(dialog).getAllByText(company.name, { exact: true })).toHaveLength(1)
    expect(within(dialog).queryByText('Office Address')).not.toBeInTheDocument()
    expect(within(dialog).queryByText(companyAnchorText(company))).not.toBeInTheDocument()
    expect(within(dialog).getByText('Published')).toBeInTheDocument()
    expect(
      within(dialog).queryByText(
        "Snapshot metadata from the company's canonical public job board.",
      ),
    ).not.toBeInTheDocument()
    expect(within(dialog).queryByText('Greenhouse')).not.toBeInTheDocument()
    expect(within(dialog).queryByText('Posting location')).not.toBeInTheDocument()
    expect(within(dialog).queryByText('Map anchor')).not.toBeInTheDocument()
    expect(within(dialog).queryByText(/does not infer/)).not.toBeInTheDocument()
    expect(within(dialog).queryByText(`Captured ${job.capturedAt}`)).not.toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: /open original posting/i })).toHaveAttribute(
      'href',
      job.sourceUrl,
    )
  })

  it('stacks deterministic office media before mobile metadata', async () => {
    renderJobDetails(
      <JobDetailSheet
        job={job}
        company={company}
        relatedJobs={[]}
        onSelectRelatedJob={() => undefined}
        onClose={() => undefined}
      />,
    )
    const dialog = screen.getByRole('dialog')
    await within(dialog).findByTestId('aerial-view-test-placeholder')
    const scroll = dialog.querySelector<HTMLElement>('[data-mobile-detail-scroll]')!
    const gallery = scroll.querySelector<HTMLElement>('[data-office-media-root]')!
    const galleryGrid = scroll.querySelector<HTMLElement>('[data-office-media-grid]')!
    const aerial = scroll.querySelector<HTMLElement>('[data-aerial-view-root]')!
    const places = scroll.querySelector<HTMLElement>('[data-place-photo-root]')!
    const published = within(scroll).getByText('Published')

    expect(scroll.querySelectorAll('[data-office-media-root]')).toHaveLength(1)
    expect(scroll.querySelectorAll('[data-aerial-view-root]')).toHaveLength(1)
    expect(scroll.querySelectorAll('[data-place-photo-root]')).toHaveLength(1)
    expect(gallery).toHaveAttribute('aria-label', `Office media for ${company.name}`)
    expect(galleryGrid.parentElement).toBe(gallery)
    expect(galleryGrid.children).toHaveLength(2)
    expect(aerial).toHaveClass('aspect-video')
    expect(places).toHaveClass('aspect-video')
    expect(within(gallery).getByTestId('aerial-view-test-placeholder')).toHaveTextContent(
      `Aerial View test preview for ${company.name}`,
    )
    expect(within(gallery).getByTestId('place-photo-test-placeholder')).toHaveTextContent(
      `Google Places photo test preview for ${company.name}`,
    )
    expect(aerial.compareDocumentPosition(places) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(
      places.compareDocumentPosition(published) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('omits office media for unanchored companies on desktop and mobile details', () => {
    const unanchoredCompany = testDataset.companies.find(
      (candidate) => candidate.location.state === 'unanchored',
    )!
    const unanchoredJob = testDataset.jobs.find(
      (candidate) => candidate.companyId === unanchoredCompany.id,
    )!
    const { container } = renderJobDetails(
      <>
        <DesktopJobDetailPanel
          job={unanchoredJob}
          company={unanchoredCompany}
          relatedJobs={[]}
          onBack={vi.fn()}
          onSelectRelatedJob={vi.fn()}
        />
        <JobDetailSheet
          job={unanchoredJob}
          company={unanchoredCompany}
          relatedJobs={[]}
          onSelectRelatedJob={vi.fn()}
          onClose={vi.fn()}
        />
      </>,
    )
    const desktopDetail = container.querySelector<HTMLElement>('[data-job-detail-focus]')!
    const mobileDetail = screen.getByRole('dialog')
    const officeMediaRoots =
      '[data-office-media-root], [data-aerial-view-root], [data-place-photo-root]'

    expect(desktopDetail.querySelector(officeMediaRoots)).not.toBeInTheDocument()
    expect(mobileDetail.querySelector(officeMediaRoots)).not.toBeInTheDocument()
  })

  it('renders related jobs without a company caption or numeric badge', () => {
    render(
      <RelatedJobList
        jobs={[relatedJob]}
        onSelectJob={() => undefined}
      />,
    )

    expect(screen.getByRole('heading', { name: 'Other jobs' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: new RegExp(relatedJob.title) })).toBeInTheDocument()
    expect(
      screen.queryByText(`${company.name} roles attached to ${companyAnchorText(company)}`),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('1')).not.toBeInTheDocument()
    expect(screen.queryByText(relatedJob.locationLabel)).not.toBeInTheDocument()
  })

  it('renders nothing when there are no related jobs', () => {
    const { container } = render(
      <RelatedJobList
        jobs={[]}
        onSelectJob={() => undefined}
      />,
    )

    expect(container).toBeEmptyDOMElement()
  })

  it('selects another company listing from mobile job details', async () => {
    const user = userEvent.setup()
    const onSelectRelatedJob = vi.fn()
    renderJobDetails(
      <JobDetailSheet
        job={job}
        company={company}
        relatedJobs={[relatedJob]}
        onSelectRelatedJob={onSelectRelatedJob}
        onClose={() => undefined}
      />,
    )

    await user.click(screen.getByRole('button', { name: new RegExp(relatedJob.title) }))
    expect(onSelectRelatedJob).toHaveBeenCalledWith(relatedJob)
  })

  it('renders one deterministic office media gallery without Street View in desktop details', async () => {
    const { container } = renderJobDetails(
      <DesktopJobDetailPanel
        job={job}
        company={company}
        relatedJobs={[relatedJob]}
        onBack={vi.fn()}
        onSelectRelatedJob={vi.fn()}
      />,
    )
    const detail = container.querySelector<HTMLElement>('[data-job-detail-focus]')!
    await within(detail).findByTestId('aerial-view-test-placeholder')
    const gallery = detail.querySelector<HTMLElement>('[data-office-media-root]')!
    const galleryGrid = detail.querySelector<HTMLElement>('[data-office-media-grid]')!
    const aerial = detail.querySelector<HTMLElement>('[data-aerial-view-root]')!
    const places = detail.querySelector<HTMLElement>('[data-place-photo-root]')!

    expect(detail.querySelectorAll('[data-office-media-root]')).toHaveLength(1)
    expect(detail.querySelectorAll('[data-aerial-view-root]')).toHaveLength(1)
    expect(detail.querySelectorAll('[data-place-photo-root]')).toHaveLength(1)
    expect(gallery).toHaveAttribute('aria-label', `Office media for ${company.name}`)
    expect(galleryGrid.parentElement).toBe(gallery)
    expect(galleryGrid.children).toHaveLength(2)
    expect(aerial).toHaveClass('aspect-video')
    expect(places).toHaveClass('aspect-video')
    expect(within(gallery).getByTestId('aerial-view-test-placeholder')).toHaveTextContent(
      `Aerial View test preview for ${company.name}`,
    )
    expect(within(gallery).getByTestId('place-photo-test-placeholder')).toHaveTextContent(
      `Google Places photo test preview for ${company.name}`,
    )
    expect(
      within(detail).queryByRole('button', { name: 'Open Street View' }),
    ).not.toBeInTheDocument()
  })

  it('orders desktop detail identity before Aerial View, Places, and the job title', async () => {
    const { container } = renderJobDetails(
      <DesktopJobDetailPanel
        job={job}
        company={company}
        relatedJobs={[relatedJob]}
        onBack={vi.fn()}
        onSelectRelatedJob={vi.fn()}
      />,
    )
    await screen.findByTestId('aerial-view-test-placeholder')
    const identity = container.querySelector<HTMLElement>('[data-detail-company-identity]')!
    const gallery = container.querySelector<HTMLElement>('[data-office-media-root]')!
    const aerial = container.querySelector<HTMLElement>('[data-aerial-view-root]')!
    const places = container.querySelector<HTMLElement>('[data-place-photo-root]')!
    const title = screen.getByRole('heading', { name: job.title })

    expect(identity.compareDocumentPosition(gallery) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(aerial.compareDocumentPosition(places) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(gallery.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('keeps desktop details to identity, useful data, actions, and related jobs', () => {
    const { container } = renderJobDetails(
      <DesktopJobDetailPanel
        job={job}
        company={company}
        relatedJobs={[relatedJob]}
        onBack={vi.fn()}
        onSelectRelatedJob={vi.fn()}
      />,
    )
    const detail = container.querySelector<HTMLElement>('[data-job-detail-focus]')!

    expect(within(detail).getAllByText(company.name, { exact: true })).toHaveLength(1)
    expect(within(detail).queryByText('Office Address')).not.toBeInTheDocument()
    expect(within(detail).queryByText(companyAnchorText(company))).not.toBeInTheDocument()
    expect(within(detail).getByText('Published')).toBeInTheDocument()
    expect(
      within(detail).queryByText(/^(Greenhouse|Ashby|Lever|Company site)$/),
    ).not.toBeInTheDocument()
    expect(within(detail).queryByText('Posting location')).not.toBeInTheDocument()
    expect(within(detail).queryByText('Office anchor')).not.toBeInTheDocument()
    expect(within(detail).queryByText(/Salary, office attendance/)).not.toBeInTheDocument()
    expect(within(detail).queryByText(`Captured ${job.capturedAt}`)).not.toBeInTheDocument()
    expect(within(detail).getByRole('link', { name: /open original posting/i })).toHaveAttribute(
      'href',
      job.sourceUrl,
    )
    expect(
      within(detail).getByRole('heading', { name: 'Other jobs' }),
    ).toBeInTheDocument()
  })

  it('resets an empty result set', async () => {
    const user = userEvent.setup()
    const onReset = vi.fn()
    render(<EmptyResults onReset={onReset} />)
    await user.click(screen.getByRole('button', { name: 'Reset search' }))
    expect(onReset).toHaveBeenCalledOnce()
  })
})
