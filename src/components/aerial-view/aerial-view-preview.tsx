import { useEffect, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import type { ExactAnchoredCompany } from '@/data/types'
import {
  googleMapsConfig,
  type GoogleMapsConfigResult,
} from '@/lib/google-maps-config'

import {
  lookupAerialView,
  type AerialViewLookupResult,
} from './aerial-view-client'

export type AerialViewPreviewProps = {
  company: ExactAnchoredCompany
  config?: GoogleMapsConfigResult
  lookup?: typeof lookupAerialView
}

type PreviewResult =
  | { status: 'loading' }
  | AerialViewLookupResult
  | { status: 'error'; error: Error }

type PreviewState = {
  requestIdentity: string
  result: PreviewResult
}

function isAbortError(cause: unknown) {
  return (
    (cause instanceof Error || cause instanceof DOMException) &&
    cause.name === 'AbortError'
  )
}

function normalizeError(cause: unknown) {
  return cause instanceof Error ? cause : new Error(String(cause))
}

function StateMessage({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex h-full items-center justify-center bg-muted p-4 text-center text-sm font-medium text-muted-foreground @xs/aerial-view:p-6"
    >
      {children}
    </div>
  )
}

function ActivePreview({ company, result }: {
  company: ExactAnchoredCompany
  result: Extract<AerialViewLookupResult, { status: 'active' }>
}) {
  return (
    <video
      aria-label={`Google Aerial View video for ${company.name}`}
      className="h-full w-full bg-ink object-cover"
      autoPlay
      controls
      muted
      playsInline
      preload="metadata"
      src={result.videoUri}
      poster={result.posterUri}
    />
  )
}

function RequestError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-3 bg-destructive/10 p-4 text-center text-destructive @xs/aerial-view:p-6"
    >
      <p className="m-0 text-sm font-medium">{error.message}</p>
      <Button
        type="button"
        className="w-full @xs/aerial-view:w-auto"
        size="sm"
        variant="destructive"
        onClick={onRetry}
      >
        Retry Aerial View
      </Button>
    </div>
  )
}

function ConfigurationError({ error }: { error: Error }) {
  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-1 bg-destructive/10 p-4 text-center text-destructive @xs/aerial-view:p-6"
    >
      <p className="m-0 text-sm font-medium">{error.message}</p>
      <p className="m-0 font-mono text-[10px] tracking-[0.08em] uppercase">
        Check the Google Maps runtime configuration and required credentials.
      </p>
    </div>
  )
}

export function AerialViewPreview({
  company,
  config = googleMapsConfig,
  lookup = lookupAerialView,
}: AerialViewPreviewProps) {
  const [attempt, setAttempt] = useState(0)
  const address = company.location.office.address
  const requestIdentity = JSON.stringify([company.id, address, attempt])
  const [previewState, setPreviewState] = useState<PreviewState>({
    requestIdentity,
    result: { status: 'loading' },
  })
  const runtimeConfig = config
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

      void lookup({
        address,
        apiKey: productionApiKey,
        signal: controller.signal,
      }).then(
        (result) => {
          if (!controller.signal.aborted) {
            setPreviewState({ requestIdentity, result })
          }
        },
        (cause: unknown) => {
          if (!controller.signal.aborted && !isAbortError(cause)) {
            setPreviewState({
              requestIdentity,
              result: { status: 'error', error: normalizeError(cause) },
            })
          }
        },
      )
    })

    return () => controller.abort()
  }, [address, lookup, productionApiKey, requestIdentity])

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
        className="paper-grid flex aspect-video w-full items-center justify-center bg-muted p-4 text-center text-sm font-medium text-muted-foreground @xs/aerial-view:p-6"
      >
        Aerial View test preview for {company.name}
      </div>
    )
  } else if (result.status === 'loading') {
    content = <StateMessage>Loading Aerial View…</StateMessage>
  } else if (result.status === 'active') {
    content = <ActivePreview company={company} result={result} />
  } else if (result.status === 'processing') {
    content = <StateMessage>Aerial View is still processing for this office address.</StateMessage>
  } else if (result.status === 'unavailable') {
    content = <StateMessage>Aerial View unavailable for this office address.</StateMessage>
  } else if (result.status === 'failed') {
    content = <StateMessage>Aerial View could not be generated for this office address.</StateMessage>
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
      className="@container/aerial-view aspect-video w-full overflow-hidden rounded-xl bg-card text-card-foreground ring-1 ring-ink/10"
    >
      {content}
    </section>
  )
}
