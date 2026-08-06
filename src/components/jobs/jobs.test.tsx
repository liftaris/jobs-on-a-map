import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { dataset } from '@/data/jobs'
import { OfficeViewProvider, useOfficeView } from '@/components/map/office-view-context'
import { SearchBar } from '@/components/search/search-bar'
import { CompanyFocusBanner } from './company-focus-banner'
import { DesktopJobDetailPanel } from './desktop-job-detail-panel'
import { EmptyResults } from './empty-results'
import { JobCard } from './job-card'
import { JobDetailSheet } from './job-detail-sheet'
import { JobList } from './job-list'

const company = dataset.companies[0]!
const job = dataset.jobs.find((candidate) => candidate.companyId === company.id)!
const relatedJob = dataset.jobs.find(
  (candidate) => candidate.companyId === company.id && candidate.id !== job.id,
)!

function OfficeViewStatus() {
  const { mode, streetViewCompanyId } = useOfficeView()
  return <output>{`${mode}:${streetViewCompanyId ?? 'none'}`}</output>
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
          onClearCompany={vi.fn()}
          onReset={vi.fn()}
          onSelectJob={vi.fn()}
          onHighlightCompany={vi.fn()}
        />
      </OfficeViewProvider>,
    )
    const group = container.querySelector<HTMLElement>(
      `[data-company-group="${company.id}"]`,
    )!

    expect(group).toHaveAttribute('aria-labelledby', `company-${company.id}`)
    expect(within(group).getByRole('heading', { name: company.name })).toBeInTheDocument()
    expect(within(group).getByText('2 jobs')).toBeInTheDocument()
    expect(group.querySelectorAll('header[data-company-header]')).toHaveLength(1)
    expect(group.querySelectorAll('[data-job-row]')).toHaveLength(2)
    expect(group.querySelector(`[data-job-row="${job.id}"]`)?.tagName).toBe('ARTICLE')
  })

  it('mounts exactly one compact preview inside the focused company group when enabled', () => {
    const jobs = [job, relatedJob]
    const { container, rerender } = render(
      <OfficeViewProvider>
        <JobList
          groups={[{ company, jobs }]}
          selectedCompanyId={company.id}
          onClearCompany={vi.fn()}
          onReset={vi.fn()}
          onSelectJob={vi.fn()}
          onHighlightCompany={vi.fn()}
          showFocusedCompanyPreview
        />
      </OfficeViewProvider>,
    )
    const group = container.querySelector<HTMLElement>(
      `[data-company-group="${company.id}"]`,
    )!

    expect(group.querySelectorAll('[data-3d-preview-root="compact"]')).toHaveLength(1)
    expect(container.querySelectorAll('[data-3d-preview-root="compact"]')).toHaveLength(1)

    rerender(
      <OfficeViewProvider>
        <JobList
          groups={[{ company, jobs }]}
          selectedCompanyId={company.id}
          onClearCompany={vi.fn()}
          onReset={vi.fn()}
          onSelectJob={vi.fn()}
          onHighlightCompany={vi.fn()}
        />
      </OfficeViewProvider>,
    )
    expect(container.querySelectorAll('[data-3d-preview-root="compact"]')).toHaveLength(0)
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

  it('offers a canonical source link from details', () => {
    render(
      <JobDetailSheet
        job={job}
        company={company}
        relatedJobs={[]}
        onSelectRelatedJob={() => undefined}
        onClose={() => undefined}
      />,
    )
    expect(screen.getByRole('link', { name: /open original posting/i })).toHaveAttribute(
      'href',
      job.sourceUrl,
    )
  })

  it('selects another company listing from mobile job details', async () => {
    const user = userEvent.setup()
    const onSelectRelatedJob = vi.fn()
    render(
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

  it('opens the selected company Street View from the compact 3D header preview', async () => {
    const user = userEvent.setup()
    render(
      <OfficeViewProvider>
        <CompanyFocusBanner
          company={company}
          jobCount={3}
          onClear={vi.fn()}
          show3DPreview
        />
        <OfficeViewStatus />
      </OfficeViewProvider>,
    )

    await user.click(
      screen.getByLabelText(
        `Explore 3D view of ${company.name} at ${company.office.address}`,
      ),
    )
    expect(screen.getByRole('status')).toHaveTextContent(`street-view:${company.id}`)
  })

  it('renders one deterministic Aerial View without expanded 3D or Street View in desktop details', () => {
    const { container } = render(
      <OfficeViewProvider>
        <DesktopJobDetailPanel
          job={job}
          company={company}
          relatedJobs={[relatedJob]}
          onBack={vi.fn()}
          onSelectRelatedJob={vi.fn()}
        />
      </OfficeViewProvider>,
    )
    const detail = container.querySelector<HTMLElement>('[data-job-detail-focus]')!

    expect(detail.querySelectorAll('[data-aerial-view-root]')).toHaveLength(1)
    expect(detail.querySelectorAll('[data-3d-preview-root="expanded"]')).toHaveLength(0)
    expect(within(detail).getByTestId('aerial-view-test-placeholder')).toHaveTextContent(
      `Aerial View test preview for ${company.name}`,
    )
    expect(
      within(detail).queryByRole('button', { name: 'Open Street View' }),
    ).not.toBeInTheDocument()
  })

  it('orders desktop detail identity before the Aerial View and job title', () => {
    const { container } = render(
      <OfficeViewProvider>
        <DesktopJobDetailPanel
          job={job}
          company={company}
          relatedJobs={[relatedJob]}
          onBack={vi.fn()}
          onSelectRelatedJob={vi.fn()}
        />
      </OfficeViewProvider>,
    )
    const identity = container.querySelector<HTMLElement>('[data-detail-company-identity]')!
    const preview = container.querySelector<HTMLElement>('[data-aerial-view-root]')!
    const title = screen.getByRole('heading', { name: job.title })

    expect(identity.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(preview.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('resets an empty result set', async () => {
    const user = userEvent.setup()
    const onReset = vi.fn()
    render(<EmptyResults onReset={onReset} />)
    await user.click(screen.getByRole('button', { name: 'Reset search' }))
    expect(onReset).toHaveBeenCalledOnce()
  })
})
