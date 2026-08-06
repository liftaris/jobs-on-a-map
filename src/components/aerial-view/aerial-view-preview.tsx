import { useEffect, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import type { Company } from '@/data/types'
import { googleMapsConfig } from '@/lib/google-maps-config'

import {
  lookupAerialView,
  type AerialViewLookupResult,
} from './aerial-view-client'

export type AerialViewPreviewProps = {
  company: Company
}

type PreviewResult =
  | { status: 'loading' }
  | AerialViewLookupResult
  | { status: 'error'; error: Error }

type PreviewState = {
  requestIdentity: string
  result: PreviewResult
}

function isAbortError(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'AbortError'
  )
}

function normalizeError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error))
}

function StateMessage({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex h-full items-center justify-center bg-muted p-6 text-center text-sm font-medium text-muted-foreground"
    >
      {children}
    </div>
  )
}

function ActivePreview({ company, result }: {
  company: Company
  result: Extract<AerialViewLookupResult, { status: 'active' }>
}) {
  const description =
    `Photorealistic aerial view of ${company.office.address} provided by Google Maps.`

  return (
    <div className="flex h-full min-h-0 flex-col">
      <video
        aria-label={`Google Aerial View video of ${company.office.address}`}
        className="min-h-0 w-full flex-1 bg-ink object-cover"
        autoPlay
        controls
        muted
        playsInline
        preload="metadata"
        src={result.videoUri}
        poster={result.posterUri}
      />
      <div className="flex items-center justify-between gap-3 border-t border-border bg-card px-3 py-2 text-card-foreground">
        <p className="m-0 text-xs">{description}</p>
        <span
          aria-label="Google attribution"
          className="shrink-0 font-mono text-[10px] tracking-[0.08em] uppercase"
        >
          Google
        </span>
      </div>
    </div>
  )
}

function RequestError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-3 bg-destructive/10 p-6 text-center text-destructive"
    >
      <p className="m-0 text-sm font-medium">{error.message}</p>
      <Button type="button" size="sm" variant="destructive" onClick={onRetry}>
        Retry Aerial View
      </Button>
    </div>
  )
}

function ConfigurationError({ error }: { error: Error }) {
  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-1 bg-destructive/10 p-6 text-center text-destructive"
    >
      <p className="m-0 text-sm font-medium">{error.message}</p>
      <p className="m-0 font-mono text-[10px] tracking-[0.08em] uppercase">
        Check the Google Maps runtime configuration and required credentials.
      </p>
    </div>
  )
}

export function AerialViewPreview({ company }: AerialViewPreviewProps) {
  const [attempt, setAttempt] = useState(0)
  const requestIdentity = JSON.stringify([company.id, company.office.address, attempt])
  const [previewState, setPreviewState] = useState<PreviewState>({
    requestIdentity,
    result: { status: 'loading' },
  })
  const runtimeConfig = googleMapsConfig
  const productionApiKey =
    runtimeConfig.status === 'ready' && !runtimeConfig.config.testMode
      ? runtimeConfig.config.apiKey
      : undefined

  useEffect(() => {
    if (!productionApiKey) return

    const controller = new AbortController()
    setPreviewState({ requestIdentity, result: { status: 'loading' } })

    queueMicrotask(() => {
      if (controller.signal.aborted) return

      void lookupAerialView({
        address: company.office.address,
        apiKey: productionApiKey,
        signal: controller.signal,
      }).then(
        (result) => {
          if (!controller.signal.aborted) {
            setPreviewState({ requestIdentity, result })
          }
        },
        (error: unknown) => {
          if (!controller.signal.aborted && !isAbortError(error)) {
            setPreviewState({
              requestIdentity,
              result: { status: 'error', error: normalizeError(error) },
            })
          }
        },
      )
    })

    return () => controller.abort()
  }, [company.office.address, productionApiKey, requestIdentity])

  const result: PreviewResult =
    previewState.requestIdentity === requestIdentity
      ? previewState.result
      : { status: 'loading' }

  let content: ReactNode
  if (runtimeConfig.status === 'error') {
    content = <ConfigurationError error={runtimeConfig.error} />
  } else if (runtimeConfig.config.testMode) {
    content = (
      <div
        data-testid="aerial-view-test-placeholder"
        className="paper-grid flex aspect-video w-full items-center justify-center bg-muted p-6 text-center text-sm font-medium text-muted-foreground"
      >
        Aerial View test preview for {company.name}
      </div>
    )
  } else if (result.status === 'loading') {
    content = <StateMessage>Loading Aerial View…</StateMessage>
  } else if (result.status === 'active') {
    content = <ActivePreview company={company} result={result} />
  } else if (result.status === 'processing') {
    content = <StateMessage>Aerial View is still processing for this office anchor.</StateMessage>
  } else if (result.status === 'unavailable') {
    content = <StateMessage>Aerial View unavailable for this office anchor.</StateMessage>
  } else if (result.status === 'failed') {
    content = <StateMessage>Aerial View could not be generated for this office anchor.</StateMessage>
  } else {
    content = (
      <RequestError
        error={result.error}
        onRetry={() => setAttempt((currentAttempt) => currentAttempt + 1)}
      />
    )
  }

  return (
    <section
      data-aerial-view-root
      className="aspect-video w-full overflow-hidden rounded-xl bg-card text-card-foreground ring-1 ring-ink/10"
    >
      {content}
    </section>
  )
}
