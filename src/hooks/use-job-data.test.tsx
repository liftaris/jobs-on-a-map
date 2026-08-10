import { render, screen, waitFor } from '@testing-library/react'
import { type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { JobDataSource, JobDataState } from '@/data/job-boards/data-source'
import { testDataset } from '@/test/fixtures/job-dataset'

const startTransitionSpy = vi.hoisted(() =>
  vi.fn((scope: () => void) => {
    scope()
  }),
)

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return { ...actual, startTransition: startTransitionSpy }
})

import { useJobData } from './use-job-data'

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
  const { state } = useJobData(source)
  let content: ReactNode = state.status
  if (state.status === 'ready') content = state.progress.complete ? 'complete' : 'partial'
  return <output>{content}</output>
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
})
