import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { dataset } from '@/data/jobs'
import { SearchBar } from '@/components/search/search-bar'
import { EmptyResults } from './empty-results'
import { JobCard } from './job-card'
import { JobDetailSheet } from './job-detail-sheet'

const company = dataset.companies[0]!
const job = dataset.jobs.find((candidate) => candidate.companyId === company.id)!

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

  it('offers a canonical source link from details', () => {
    render(<JobDetailSheet job={job} company={company} isDesktop onClose={() => undefined} />)
    expect(screen.getByRole('link', { name: /open original posting/i })).toHaveAttribute(
      'href',
      job.sourceUrl,
    )
  })

  it('resets an empty result set', async () => {
    const user = userEvent.setup()
    const onReset = vi.fn()
    render(<EmptyResults onReset={onReset} />)
    await user.click(screen.getByRole('button', { name: 'Reset search' }))
    expect(onReset).toHaveBeenCalledOnce()
  })
})
