import type { ReactNode } from 'react'
import DatabaseIcon from 'lucide-react/dist/esm/icons/database.mjs'
import { AppHeader } from '@/components/layout/app-header'
import { Button } from '@/components/ui/button'
import type { FeedError, JobDataState } from '@/data/job-boards/data-source'
import type { JobDataHookState } from '@/hooks/use-job-data'

export type ReadyJobDataState = Extract<JobDataState, { status: 'ready' }>

function errorMessages(errors: readonly FeedError[]): string[] {
  return errors.map(({ message }) => message)
}

export function JobDataNotice({ state }: { state: ReadyJobDataState }) {
  const messages = errorMessages(state.errors)
  if (state.progress.retainedCompanyIds.length === 0 && messages.length === 0) return null

  return (
    <div className="flex min-w-0 max-w-full basis-full items-center gap-2 lg:basis-auto">
      {state.progress.retainedCompanyIds.length > 0 ? (
        <span
          role="status"
          aria-live="polite"
          className="min-w-0 truncate font-mono text-[9px] text-muted-foreground"
        >
          Using retained board data
        </span>
      ) : null}
      {messages.length > 0 ? (
        <div
          role="alert"
          className="max-h-20 min-w-0 overflow-y-auto rounded-md border border-destructive/30 bg-card px-2 py-1 text-xs text-destructive"
        >
          <ul className="list-disc space-y-0.5 pl-4">
            {messages.map((message, index) => (
              <li key={`${state.errors[index]?.companyId ?? 'feed'}-${index}`}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

export type JobDataBoundaryProps = {
  state: JobDataHookState
  retry: () => void
  children: ReactNode
}

export function JobDataBoundary({ state, retry, children }: JobDataBoundaryProps) {
  if (state.status === 'ready') return children

  const messages =
    state.status === 'error'
      ? errorMessages(state.errors)
      : state.status === 'unexpected-error'
        ? [state.error.message]
        : []

  return (
    <div className="grid h-svh min-h-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-background">
      <AppHeader />
      <main className="grid min-h-0 place-items-center overflow-auto p-6">
        {state.status === 'loading' ? (
          <div role="status" aria-live="polite" className="text-center">
            <DatabaseIcon aria-hidden="true" className="mx-auto mb-3 size-6 text-primary" />
            <p className="text-sm font-medium text-foreground">Loading job data</p>
          </div>
        ) : (
          <section
            role="alert"
            aria-labelledby="job-data-error-title"
            className="w-full max-w-xl rounded-xl border border-destructive/30 bg-card p-5 shadow-sm"
          >
            <h2 id="job-data-error-title" className="text-lg font-semibold text-foreground">
              Job data is unavailable
            </h2>
            {messages.length > 0 ? (
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-destructive">
                {messages.map((message, index) => (
                  <li key={index}>{message}</li>
                ))}
              </ul>
            ) : null}
            <Button className="mt-4" type="button" onClick={retry}>
              Retry job data
            </Button>
          </section>
        )}
      </main>
    </div>
  )
}
