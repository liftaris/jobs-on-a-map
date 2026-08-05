import { fireEvent, render, screen } from '@testing-library/react'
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

  it('opens details from a job card', async () => {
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

  it('opens details when the non-interactive card surface is clicked', () => {
    const onSelect = vi.fn()
    const { container } = render(
      <JobCard
        job={job}
        company={company}
        onSelect={onSelect}
        onHighlight={() => undefined}
      />,
    )

    fireEvent.click(container.querySelector('[data-slot="card-content"]')!)
    expect(onSelect).toHaveBeenCalledWith(job)
  })

  it('keeps a keyboard-owned card highlight when the pointer leaves', () => {
    const onHighlight = vi.fn()
    const { container } = render(
      <JobCard
        job={job}
        company={company}
        onSelect={() => undefined}
        onHighlight={onHighlight}
      />,
    )
    const card = container.querySelector<HTMLElement>('[data-slot="card"]')!
    const title = screen.getByRole('button', { name: job.title })

    title.focus()
    fireEvent.mouseEnter(card)
    fireEvent.mouseLeave(card)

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

  it('opens the selected company Street View from the expanded 3D detail preview', async () => {
    const user = userEvent.setup()
    render(
      <OfficeViewProvider>
        <DesktopJobDetailPanel
          job={job}
          company={company}
          relatedJobs={[relatedJob]}
          onBack={vi.fn()}
          onSelectRelatedJob={vi.fn()}
        />
        <OfficeViewStatus />
      </OfficeViewProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Open Street View' }))
    expect(screen.getByRole('status')).toHaveTextContent(`street-view:${company.id}`)
  })

  it('resets an empty result set', async () => {
    const user = userEvent.setup()
    const onReset = vi.fn()
    render(<EmptyResults onReset={onReset} />)
    await user.click(screen.getByRole('button', { name: 'Reset search' }))
    expect(onReset).toHaveBeenCalledOnce()
  })
})
