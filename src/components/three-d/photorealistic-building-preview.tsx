import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { CameraIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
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
  variant: 'compact' | 'expanded'
  onActivate: () => void
}

function PreviewGraphic({ label, compact = false }: { label: string; compact?: boolean }) {
  return (
    <div
      aria-label={label}
      className={`paper-grid relative flex h-full items-end overflow-hidden bg-secondary ${
        compact ? 'min-h-20' : 'min-h-28'
      }`}
    >
      <div className="absolute inset-x-0 bottom-0 h-2/3 bg-[linear-gradient(135deg,transparent_28%,color-mix(in_oklab,var(--primary)_28%,transparent)_28%_34%,transparent_34%_48%,color-mix(in_oklab,var(--primary)_18%,transparent)_48%_55%,transparent_55%)]" />
      <span
        className={`relative rounded-md bg-background/90 font-mono text-[9px] tracking-[0.08em] text-foreground uppercase ring-1 ring-border ${
          compact ? 'm-2 px-1.5 py-1' : 'm-3 px-2 py-1'
        }`}
      >
        {compact ? '3D' : label}
      </span>
    </div>
  )
}

function PreviewFallback({
  company,
  variant,
  onActivate,
}: PhotorealisticBuildingPreviewProps) {
  const visual = (
    <>
      <div
        data-testid="3d-preview-fallback"
        className={variant === 'compact' ? 'h-20' : 'aspect-video'}
      >
        <PreviewGraphic label="3D preview loads when visible" compact={variant === 'compact'} />
      </div>
      <TilesAttribution attribution={GOOGLE_3D_TILES_FALLBACK_ATTRIBUTION} />
    </>
  )

  if (variant === 'compact') {
    return (
      <button
        type="button"
        aria-label={`Explore 3D view of ${company.name} at ${company.office.address}`}
        className="block w-full overflow-hidden rounded-lg text-left ring-1 ring-ink/10 outline-none focus-visible:ring-3 focus-visible:ring-primary"
        onClick={onActivate}
      >
        {visual}
      </button>
    )
  }

  return (
    <section
      aria-label={`Loading interactive 3D view of ${company.name} at ${company.office.address}`}
      className="w-full overflow-hidden rounded-xl bg-card text-card-foreground ring-1 ring-ink/10"
    >
      {visual}
      <div className="flex justify-end border-t border-ink/10 bg-ink p-1">
        <Button type="button" size="xs" variant="secondary" onClick={onActivate}>
          <CameraIcon data-icon="inline-start" aria-hidden="true" />
          Open Street View
        </Button>
      </div>
    </section>
  )
}

function TestModePlaceholder({
  company,
  variant,
  onActivate,
}: PhotorealisticBuildingPreviewProps) {
  const visual = (
    <div
      data-testid="3d-preview-test-placeholder"
      className={variant === 'compact' ? 'h-20' : 'aspect-video'}
    >
      <PreviewGraphic label="Deterministic 3D test preview" compact={variant === 'compact'} />
    </div>
  )

  if (variant === 'compact') {
    return (
      <button
        type="button"
        aria-label={`Explore 3D view of ${company.name} at ${company.office.address}`}
        className="block w-full overflow-hidden rounded-lg text-left ring-1 ring-ink/10 outline-none focus-visible:ring-3 focus-visible:ring-primary"
        onClick={onActivate}
      >
        {visual}
      </button>
    )
  }

  return (
    <section
      role="region"
      aria-label={`Interactive 3D view of ${company.name} at ${company.office.address}`}
      className="w-full overflow-hidden rounded-xl bg-card text-card-foreground ring-1 ring-ink/10"
    >
      {visual}
      <div className="flex justify-end border-t border-ink/10 bg-ink p-1">
        <Button type="button" size="xs" variant="secondary" onClick={onActivate}>
          <CameraIcon data-icon="inline-start" aria-hidden="true" />
          Open Street View
        </Button>
      </div>
    </section>
  )
}

function ConfigurationError({
  company,
  variant,
  error,
}: PhotorealisticBuildingPreviewProps & { error: Error }) {
  return (
    <section
      aria-label={`3D preview unavailable for ${company.name}`}
      className={`overflow-hidden bg-card ring-1 ring-destructive/30 ${
        variant === 'compact' ? 'rounded-lg' : 'rounded-xl'
      }`}
    >
      <div
        className={`flex flex-col justify-center gap-1 bg-destructive/10 p-3 text-left text-destructive ${
          variant === 'compact' ? 'min-h-20' : 'min-h-28'
        }`}
      >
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
    content = <ConfigurationError {...props} error={googleMapsConfig.error} />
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
      data-3d-preview-root={props.variant}
      className="w-full"
    >
      {content}
    </div>
  )
}
