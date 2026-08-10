import CameraIcon from 'lucide-react/dist/esm/icons/camera.mjs'
import MapIcon from 'lucide-react/dist/esm/icons/map.mjs'
import type { RefObject } from 'react'
import { Button } from '@/components/ui/button'
import type { OfficeViewMode } from './office-view-context'

export type MapViewModeControlProps = {
  mode: OfficeViewMode
  mapButtonRef: RefObject<HTMLButtonElement | null>
  streetViewDescription: string
  streetViewDisabled: boolean
  onShowMap: () => void
  onShowStreetView: () => void
}

export function MapViewModeControl({
  mode,
  mapButtonRef,
  streetViewDescription,
  streetViewDisabled,
  onShowMap,
  onShowStreetView,
}: MapViewModeControlProps) {
  return (
    <div
      role="group"
      aria-label="Map view mode"
      className="absolute top-3 left-1/2 z-50 flex -translate-x-1/2 gap-1 rounded-lg border border-border/80 bg-card/95 p-1 shadow-lg backdrop-blur-sm"
    >
      <Button
        ref={mapButtonRef}
        type="button"
        size="sm"
        variant={mode === 'map' ? 'default' : 'ghost'}
        aria-pressed={mode === 'map'}
        onClick={onShowMap}
      >
        <MapIcon data-icon="inline-start" aria-hidden="true" />
        Map
      </Button>
      <Button
        type="button"
        size="sm"
        variant={mode === 'street-view' ? 'default' : 'ghost'}
        aria-pressed={mode === 'street-view'}
        aria-describedby="street-view-mode-description"
        disabled={streetViewDisabled}
        title={streetViewDescription}
        onClick={onShowStreetView}
      >
        <CameraIcon data-icon="inline-start" aria-hidden="true" />
        Street View
      </Button>
      <span id="street-view-mode-description" className="sr-only">
        {streetViewDescription}
      </span>
    </div>
  )
}
