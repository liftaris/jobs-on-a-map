import { render, screen, waitFor } from '@testing-library/react'
import { startTransition, StrictMode, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { JobDataSource, JobDataState } from '@/data/job-boards/data-source'
import { testDataset } from '@/test/fixtures/job-dataset'

import { useJobData, type JobDataScheduler } from './use-job-data'

const startTransitionSpy = vi.fn<typeof startTransition>((scope) => {
  scope()
})
const scheduler: JobDataScheduler = { startTransition: startTransitionSpy }

function readyState(complete: boolean): Extract<JobDataState, { status: 'ready' }> {
  return {
    status: 'ready',
    dataset: testDataset,
    progress: {
      runId: 'priority-test',
      complete,
      companyCount: testDataset.companies.length,
      jobCount: testDataset.jobs.length,
      errorCount: 0,
      retainedCompanyIds: [],
    },
    errors: [],
  }
}

function Harness({ source }: { source: JobDataSource }) {
  const { state } = useJobData(source, scheduler)
  let content: ReactNode = state.status
  if (state.status === 'ready') content = state.progress.complete ? 'complete' : 'partial'
  return <output>{content}</output>
}

function InlineSchedulerHarness({ source }: { source: JobDataSource }) {
  const { state } = useJobData(source, {
    startTransition(scope) {
      scope()
    },
  })
  return <output>{state.status}</output>
}

describe('useJobData update priority', () => {
  beforeEach(() => {
    startTransitionSpy.mockClear()
  })

  it('commits the first ready state urgently and transitions later ready emissions', async () => {
    const source: JobDataSource = {
      async load(_signal, emit) {
        emit(readyState(false))
        emit(readyState(true))
      },
    }

    render(<Harness source={source} />)

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('complete'))
    expect(startTransitionSpy).toHaveBeenCalledTimes(1)
  })

  it('keeps terminal errors urgent after a ready emission', async () => {
    const source: JobDataSource = {
      async load(_signal, emit) {
        emit(readyState(false))
        emit({
          status: 'error',
          errors: [
            {
              companyId: 'acme',
              provider: 'greenhouse',
              boardId: 'acme',
              code: 'provider-request-failed',
              message: 'provider failed',
            },
          ],
        })
      },
    }

    render(<Harness source={source} />)

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('error'))
    expect(startTransitionSpy).not.toHaveBeenCalled()
  })

  it('does not restart loading when a caller provides an inline scheduler', async () => {
    const load = vi.fn<JobDataSource['load']>(async (_signal, emit) => {
      emit(readyState(true))
    })

    render(
      <StrictMode>
        <InlineSchedulerHarness source={{ load }} />
      </StrictMode>,
    )

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('ready'))
    expect(load).toHaveBeenCalledTimes(1)
  })
})
