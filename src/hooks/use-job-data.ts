import { startTransition, useCallback, useEffect, useEffectEvent, useState } from 'react'
import type { JobDataSource, JobDataState } from '@/data/job-boards/data-source'

export type JobDataHookState =
  | JobDataState
  | { status: 'unexpected-error'; error: Error }

export type JobDataScheduler = {
  startTransition: typeof startTransition
}

const defaultScheduler: JobDataScheduler = { startTransition }

function unexpectedError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error('Unexpected job-data source failure')
}

export function useJobData(
  source: JobDataSource,
  scheduler: JobDataScheduler = defaultScheduler,
) {
  const [state, setState] = useState<JobDataHookState>({ status: 'loading' })
  const [generation, setGeneration] = useState(0)
  const scheduleTransition = useEffectEvent((scope: Parameters<typeof startTransition>[0]) => {
    scheduler.startTransition(scope)
  })

  useEffect(() => {
    const controller = new AbortController()
    let readySeen = false
    setState({ status: 'loading' })

    queueMicrotask(() => {
      if (controller.signal.aborted) return

      const handleUnexpectedError = (cause: unknown) => {
        if (!controller.signal.aborted) {
          setState({ status: 'unexpected-error', error: unexpectedError(cause) })
        }
      }

      try {
        void source
          .load(controller.signal, (nextState) => {
            if (controller.signal.aborted) return
            if (nextState.status === 'ready' && readySeen) {
              scheduleTransition(() => setState(nextState))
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
