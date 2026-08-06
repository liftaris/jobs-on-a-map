import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'

import type { Company } from '@/data/types'
import { googleMapsConfig } from '@/lib/google-maps-config'

import {
  GOOGLE_3D_TILES_FALLBACK_ATTRIBUTION,
  GOOGLE_PHOTOREALISTIC_3D_TILES_ROOT_URL,
} from './constants'
import { TilesAttribution } from './tiles-attribution'

const LazyPhotorealisticBuildingRenderer = lazy(
  () => import('./photorealistic-building-renderer'),
)

export { GOOGLE_PHOTOREALISTIC_3D_TILES_ROOT_URL }

export type PhotorealisticBuildingPreviewProps = {
  company: Company
  onActivate: () => void
}

function PreviewGraphic({ label }: { label: string }) {
  return (
    <div
      aria-label={label}
      className="paper-grid relative flex h-full min-h-20 items-end overflow-hidden bg-secondary"
    >
      <div className="absolute inset-x-0 bottom-0 h-2/3 bg-[linear-gradient(135deg,transparent_28%,color-mix(in_oklab,var(--primary)_28%,transparent)_28%_34%,transparent_34%_48%,color-mix(in_oklab,var(--primary)_18%,transparent)_48%_55%,transparent_55%)]" />
      <span className="relative m-2 rounded-md bg-background/90 px-1.5 py-1 font-mono text-[9px] tracking-[0.08em] text-foreground uppercase ring-1 ring-border">
        3D
      </span>
    </div>
  )
}

function PreviewFallback({
  company,
  onActivate,
}: PhotorealisticBuildingPreviewProps) {
  return (
    <button
      type="button"
      aria-label={`Explore 3D view of ${company.name} at ${company.office.address}`}
      className="block w-full overflow-hidden rounded-lg text-left ring-1 ring-ink/10 outline-none focus-visible:ring-3 focus-visible:ring-primary"
      onClick={onActivate}
    >
      <div data-testid="3d-preview-fallback" className="h-20">
        <PreviewGraphic label="3D preview loads when visible" />
      </div>
      <TilesAttribution attribution={GOOGLE_3D_TILES_FALLBACK_ATTRIBUTION} />
    </button>
  )
}

function TestModePlaceholder({
  company,
  onActivate,
}: PhotorealisticBuildingPreviewProps) {
  return (
    <button
      type="button"
      aria-label={`Explore 3D view of ${company.name} at ${company.office.address}`}
      className="block w-full overflow-hidden rounded-lg text-left ring-1 ring-ink/10 outline-none focus-visible:ring-3 focus-visible:ring-primary"
      onClick={onActivate}
    >
      <div data-testid="3d-preview-test-placeholder" className="h-20">
        <PreviewGraphic label="Deterministic 3D test preview" />
      </div>
    </button>
  )
}

function ConfigurationError({
  company,
  error,
}: Pick<PhotorealisticBuildingPreviewProps, 'company'> & { error: Error }) {
  return (
    <section
      aria-label={`3D preview unavailable for ${company.name}`}
      className="overflow-hidden rounded-lg bg-card ring-1 ring-destructive/30"
    >
      <div className="flex min-h-20 flex-col justify-center gap-1 bg-destructive/10 p-3 text-left text-destructive">
        <span role="alert" className="text-sm font-medium">{error.message}</span>
        <span className="font-mono text-[9px] tracking-[0.08em] uppercase">
          Check the Google Maps runtime configuration
        </span>
      </div>
    </section>
  )
}

function useVisibility(enabled: boolean) {
  const elementRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!enabled || visible) return

    const element = elementRef.current
    if (!element) return

    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '200px 0px', threshold: 0.01 },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [enabled, visible])

  return { elementRef, visible }
}

export function PhotorealisticBuildingPreview(props: PhotorealisticBuildingPreviewProps) {
  const productionReady =
    googleMapsConfig.status === 'ready' && !googleMapsConfig.config.testMode
  const { elementRef, visible } = useVisibility(productionReady)

  let content: ReactNode
  if (googleMapsConfig.status === 'error') {
    content = <ConfigurationError company={props.company} error={googleMapsConfig.error} />
  } else if (googleMapsConfig.config.testMode) {
    content = <TestModePlaceholder {...props} />
  } else {
    content = (
      <Suspense fallback={<PreviewFallback {...props} />}>
        {visible ? (
          <LazyPhotorealisticBuildingRenderer
            {...props}
            apiKey={googleMapsConfig.config.apiKey}
          />
        ) : (
          <PreviewFallback {...props} />
        )}
      </Suspense>
    )
  }

  return (
    <div
      ref={productionReady ? elementRef : undefined}
      data-3d-preview-root="compact"
      className="w-full"
    >
      {content}
    </div>
  )
}
