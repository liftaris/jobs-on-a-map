import { startTransition, useCallback, useEffect, useState } from 'react'
import type { JobDataSource, JobDataState } from '@/data/job-boards/data-source'

export type JobDataHookState =
  | JobDataState
  | { status: 'unexpected-error'; error: Error }

function unexpectedError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Unexpected job-data source failure')
}

export function useJobData(source: JobDataSource) {
  const [state, setState] = useState<JobDataHookState>({ status: 'loading' })
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let readySeen = false
    setState({ status: 'loading' })

    queueMicrotask(() => {
      if (controller.signal.aborted) return

      const handleUnexpectedError = (error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: 'unexpected-error', error: unexpectedError(error) })
        }
      }

      try {
        void source
          .load(controller.signal, (nextState) => {
            if (controller.signal.aborted) return
            if (nextState.status === 'ready' && readySeen) {
              startTransition(() => setState(nextState))
              return
            }
            if (nextState.status === 'ready') readySeen = true
            setState(nextState)
          })
          .catch(handleUnexpectedError)
      } catch (error) {
        handleUnexpectedError(error)
      }
    })

    return () => controller.abort()
  }, [generation, source])

  const retry = useCallback(() => {
    setGeneration((currentGeneration) => currentGeneration + 1)
  }, [])

  return { state, retry }
}
