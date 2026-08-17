import { lazy, Suspense, useCallback, useState, type ComponentType } from 'react'

import { LazyImportErrorBoundary } from '@/components/lazy-import-error-boundary'
import { Button } from '@/components/ui/button'
import type { JobMapFeatureProps } from './job-map-feature'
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

type JobMapFeatureModule = {
  default: ComponentType<JobMapFeatureProps>
}

export type JobMapFeatureBoundaryProps = JobMapFeatureProps & {
  loadFeature?: () => Promise<JobMapFeatureModule>
  resetFeature?: () => void
}

export type JobMapFeatureIntegration = {
  component: ComponentType<JobMapFeatureProps>
  prepare: () => void
}

export function JobMapFeatureBoundary({
  loadFeature = loadJobMapFeature,
  resetFeature = resetJobMapFeature,
  ...props
}: JobMapFeatureBoundaryProps) {
  const [attempt, setAttempt] = useState(0)
  const [LazyJobMapFeature, setLazyJobMapFeature] = useState(() => lazy(loadFeature))
  const retry = useCallback(() => {
    resetFeature()
    setLazyJobMapFeature(() => lazy(loadFeature))
    setAttempt((current) => current + 1)
  }, [loadFeature, resetFeature])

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
