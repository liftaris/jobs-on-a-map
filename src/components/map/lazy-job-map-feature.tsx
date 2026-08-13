import { lazy, Suspense, useCallback, useState } from 'react'

import { LazyImportErrorBoundary } from '@/components/lazy-import-error-boundary'
import { Button } from '@/components/ui/button'
import type { ResolvedJobMapProps } from './resolved-job-map'
import { loadJobMapFeature, resetJobMapFeature } from './job-map-feature-loader'
import { MapError } from './map-error'

function renderMapFeatureLoadError(error: Error, onRetry: () => void) {
  return (
    <MapError
      message={error.message}
      action={
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          Retry map
        </Button>
      }
    />
  )
}

export function JobMapFeatureBoundary(props: ResolvedJobMapProps) {
  const [attempt, setAttempt] = useState(0)
  const [LazyJobMapFeature, setLazyJobMapFeature] = useState(() => lazy(loadJobMapFeature))
  const retry = useCallback(() => {
    resetJobMapFeature()
    setLazyJobMapFeature(() => lazy(loadJobMapFeature))
    setAttempt((current) => current + 1)
  }, [])

  return (
    <LazyImportErrorBoundary
      key={attempt}
      onRetry={retry}
      renderError={renderMapFeatureLoadError}
    >
      <Suspense
        fallback={
          <div
            role="status"
            className="grid h-full min-h-96 place-items-center bg-muted p-4 text-center font-mono text-xs text-foreground"
          >
            Loading map…
          </div>
        }
      >
        <LazyJobMapFeature {...props} />
      </Suspense>
    </LazyImportErrorBoundary>
  )
}
