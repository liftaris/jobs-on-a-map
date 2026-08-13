import { lazy, Suspense, useCallback, useState } from 'react'

import { LazyImportErrorBoundary } from '@/components/lazy-import-error-boundary'
import { Button } from '@/components/ui/button'
import type { ExactAnchoredCompany } from '@/data/types'
import { loadOfficeMediaGallery } from './office-media-gallery-loader'

function renderOfficeMediaLoadError(error: Error, onRetry: () => void) {
  return (
    <div
      role="alert"
      className="grid aspect-video w-full place-items-center gap-3 rounded-xl bg-destructive/10 p-4 text-center text-sm font-medium text-destructive"
    >
      <span>{error.message}</span>
      <Button type="button" size="sm" variant="outline" onClick={onRetry}>
        Retry office media
      </Button>
    </div>
  )
}

export function LazyOfficeMediaGallery({ company }: { company: ExactAnchoredCompany }) {
  const [attempt, setAttempt] = useState(0)
  const [OfficeMediaGallery, setOfficeMediaGallery] = useState(() =>
    lazy(loadOfficeMediaGallery),
  )
  const retry = useCallback(() => {
    setOfficeMediaGallery(() => lazy(loadOfficeMediaGallery))
    setAttempt((current) => current + 1)
  }, [])

  return (
    <LazyImportErrorBoundary
      key={attempt}
      onRetry={retry}
      renderError={renderOfficeMediaLoadError}
    >
      <Suspense
        fallback={
          <div
            role="status"
            className="grid aspect-video w-full place-items-center rounded-xl bg-muted p-4 text-center text-sm font-medium text-foreground"
          >
            Loading office media…
          </div>
        }
      >
        <OfficeMediaGallery company={company} />
      </Suspense>
    </LazyImportErrorBoundary>
  )
}
