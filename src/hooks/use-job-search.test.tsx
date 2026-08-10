import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'

import { testDataset } from '@/test/fixtures/job-dataset'
import { useJobSearch } from './use-job-search'

type SearchActions = Pick<
  ReturnType<typeof useJobSearch>,
  'selectCompany' | 'clearCompany' | 'selectJob' | 'selectRelatedJob' | 'clearSelectedJob'
>

const snapshots: SearchActions[] = []

function Harness() {
  const search = useJobSearch(testDataset)
  snapshots.push({
    selectCompany: search.selectCompany,
    clearCompany: search.clearCompany,
    selectJob: search.selectJob,
    selectRelatedJob: search.selectRelatedJob,
    clearSelectedJob: search.clearSelectedJob,
  })

  return (
    <button type="button" onClick={() => search.setQuery('engineer')}>
      Change query
    </button>
  )
}

describe('useJobSearch action identity', () => {
  beforeEach(() => {
    snapshots.length = 0
    window.history.replaceState(null, '', '/')
  })

  it('keeps workspace actions stable across urgent and deferred query renders', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const first = snapshots.at(-1)!

    await user.click(screen.getByRole('button', { name: 'Change query' }))
    await waitFor(() => expect(snapshots.length).toBeGreaterThan(1))
    const last = snapshots.at(-1)!

    expect(last.selectCompany).toBe(first.selectCompany)
    expect(last.clearCompany).toBe(first.clearCompany)
    expect(last.selectJob).toBe(first.selectJob)
    expect(last.selectRelatedJob).toBe(first.selectRelatedJob)
    expect(last.clearSelectedJob).toBe(first.clearSelectedJob)
  })
})
