import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { testDataset } from '@/test/fixtures/job-dataset'
import { useJobSearch } from './use-job-search'

const largeEnterpriseJob = testDataset.jobs.find(
  ({ id }) => id === 'klaviyo-account-executive-large-enterprise',
)!
const midEnterpriseJob = testDataset.jobs.find(
  ({ id }) => id === 'klaviyo-account-executive-mid-enterprise',
)!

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

function InteractionHarness() {
  const search = useJobSearch(testDataset)
  const state = {
    selectedJobId: search.selectedJob?.id ?? null,
    focusedCompanyId: search.focusedCompanyId ?? null,
    highlightedCompanyId: search.highlightedCompanyId ?? null,
    companyFocusRevision: search.companyFocusRevision,
  }

  return (
    <>
      <button
        type="button"
        data-job-trigger-id={largeEnterpriseJob.id}
        onClick={() => search.selectJob(largeEnterpriseJob)}
      >
        Select large enterprise job
      </button>
      <button
        type="button"
        data-job-trigger-id={midEnterpriseJob.id}
        onClick={() => search.selectJob(midEnterpriseJob)}
      >
        Select mid enterprise job
      </button>
      <button type="button" onClick={() => search.selectCompany('squarespace')}>
        Select Squarespace marker
      </button>
      <button type="button" onClick={search.clearSelectedJob}>
        Clear selected job
      </button>
      <output data-testid="search-state">{JSON.stringify(state)}</output>
    </>
  )
}

type SearchState = {
  selectedJobId: string | null
  focusedCompanyId: string | null
  highlightedCompanyId: string | null
  companyFocusRevision: number
}

const searchStateSchema = z.object({
  selectedJobId: z.string().nullable(),
  focusedCompanyId: z.string().nullable(),
  highlightedCompanyId: z.string().nullable(),
  companyFocusRevision: z.number(),
})

function readSearchState(): SearchState {
  return searchStateSchema.parse(
    JSON.parse(screen.getByTestId('search-state').textContent ?? '{}'),
  )
}

async function flushAnimationFrame(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
  })
}

function stubAnimationFrames(): () => Promise<void> {
  const queuedFrames = new Map<number, FrameRequestCallback>()
  let nextFrameId = 1
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const frameId = nextFrameId++
    queuedFrames.set(frameId, callback)
    return frameId
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((frameId) => {
    queuedFrames.delete(frameId)
  })

  return async () => {
    await act(async () => {
      const callbacks = [...queuedFrames.values()]
      queuedFrames.clear()
      callbacks.forEach((callback) => callback(0))
    })
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useJobSearch interactions', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it('synchronizes repeated job and marker selections without restoring stale job focus', async () => {
    const user = userEvent.setup()
    render(<InteractionHarness />)
    const largeJobTrigger = screen.getByRole('button', { name: 'Select large enterprise job' })
    const midJobTrigger = screen.getByRole('button', { name: 'Select mid enterprise job' })
    const marker = screen.getByRole('button', { name: 'Select Squarespace marker' })

    await user.click(largeJobTrigger)
    expect(readSearchState()).toEqual({
      selectedJobId: largeEnterpriseJob.id,
      focusedCompanyId: 'klaviyo',
      highlightedCompanyId: 'klaviyo',
      companyFocusRevision: 1,
    })

    await user.click(largeJobTrigger)
    expect(readSearchState().companyFocusRevision).toBe(2)

    await user.click(midJobTrigger)
    expect(readSearchState()).toEqual({
      selectedJobId: midEnterpriseJob.id,
      focusedCompanyId: 'klaviyo',
      highlightedCompanyId: 'klaviyo',
      companyFocusRevision: 3,
    })

    await user.click(marker)
    expect(readSearchState()).toEqual({
      selectedJobId: null,
      focusedCompanyId: 'squarespace',
      highlightedCompanyId: 'squarespace',
      companyFocusRevision: 4,
    })
    await flushAnimationFrame()
    expect(marker).toHaveFocus()
    expect(midJobTrigger).not.toHaveFocus()
  })

  it('restores the originating job trigger when a selected job is cleared normally', async () => {
    const user = userEvent.setup()
    render(<InteractionHarness />)
    const jobTrigger = screen.getByRole('button', { name: 'Select large enterprise job' })

    await user.click(jobTrigger)
    await user.click(screen.getByRole('button', { name: 'Clear selected job' }))
    await flushAnimationFrame()

    expect(readSearchState().selectedJobId).toBeNull()
    expect(jobTrigger).toHaveFocus()
  })

  it('does not restore stale job focus after a marker is selected before the queued frame', async () => {
    const flushQueuedAnimationFrames = stubAnimationFrames()
    const user = userEvent.setup()
    render(<InteractionHarness />)
    const jobTrigger = screen.getByRole('button', { name: 'Select large enterprise job' })
    const marker = screen.getByRole('button', { name: 'Select Squarespace marker' })

    await user.click(jobTrigger)
    await user.click(screen.getByRole('button', { name: 'Clear selected job' }))
    await user.click(marker)
    expect(marker).toHaveFocus()

    await flushQueuedAnimationFrames()

    expect(marker).toHaveFocus()
    expect(jobTrigger).not.toHaveFocus()
  })

  it('does not restore stale job focus after another job is selected before the queued frame', async () => {
    const flushQueuedAnimationFrames = stubAnimationFrames()
    const user = userEvent.setup()
    render(<InteractionHarness />)
    const previousJobTrigger = screen.getByRole('button', {
      name: 'Select large enterprise job',
    })
    const nextJobTrigger = screen.getByRole('button', { name: 'Select mid enterprise job' })

    await user.click(previousJobTrigger)
    await user.click(screen.getByRole('button', { name: 'Clear selected job' }))
    await user.click(nextJobTrigger)
    expect(nextJobTrigger).toHaveFocus()

    await flushQueuedAnimationFrames()

    expect(readSearchState().selectedJobId).toBe(midEnterpriseJob.id)
    expect(nextJobTrigger).toHaveFocus()
    expect(previousJobTrigger).not.toHaveFocus()
  })
})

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
