import type { MapViewState } from '@deck.gl/core'
import { Tile3DLayer, type Tile3DLayerProps } from '@deck.gl/geo-layers'
import DeckGL from '@deck.gl/react'
import { CameraIcon, MinusIcon, PlusIcon, RotateCcwIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react'

import { Button } from '@/components/ui/button'
import type { Company } from '@/data/types'

import { extractTilesetAttribution } from './attribution'
import {
  GOOGLE_3D_TILES_FALLBACK_ATTRIBUTION,
  GOOGLE_PHOTOREALISTIC_3D_TILES_ROOT_URL,
} from './constants'
import { TilesAttribution } from './tiles-attribution'

type CameraViewState = MapViewState & {
  bearing: number
  pitch: number
}

type PhotorealisticBuildingRendererProps = {
  apiKey: string
  company: Company
  variant: 'compact' | 'expanded'
  onActivate: () => void
}

const MIN_ZOOM = 14
const MAX_ZOOM = 21
const MIN_PITCH = 20
const MAX_PITCH = 75
const KEYBOARD_ORBIT_STEP = 15
const KEYBOARD_PITCH_STEP = 5
const KEYBOARD_ZOOM_STEP = 0.5

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value))
}

function initialViewState(
  longitude: number,
  latitude: number,
  variant: 'compact' | 'expanded',
): CameraViewState {
  return {
    longitude,
    latitude,
    zoom: variant === 'compact' ? 14.75 : 14.25,
    bearing: -25,
    pitch: variant === 'compact' ? 50 : 45,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    minPitch: MIN_PITCH,
    maxPitch: MAX_PITCH,
  }
}

function rawErrorText(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

function looksLikeUrl(value: string): boolean {
  return /^https?:\/\//i.test(value)
}

function tileErrorText(first: string, second: string): string {
  if (looksLikeUrl(first) && !looksLikeUrl(second)) return second
  if (looksLikeUrl(second) && !looksLikeUrl(first)) return first
  return second || first
}

function cappedDevicePixelRatio(): number {
  return clamp(window.devicePixelRatio || 1, 1, 1.5)
}

export default function PhotorealisticBuildingRenderer({
  apiKey,
  company,
  variant,
  onActivate,
}: PhotorealisticBuildingRendererProps) {
  const startingViewState = useMemo(
    () => initialViewState(
      company.office.longitude,
      company.office.latitude,
      variant,
    ),
    [company.office.latitude, company.office.longitude, variant],
  )
  const [viewState, setViewState] = useState<CameraViewState>(startingViewState)
  const [attribution, setAttribution] = useState(GOOGLE_3D_TILES_FALLBACK_ATTRIBUTION)
  const [error, setError] = useState<string>()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    setViewState(startingViewState)
    setAttribution(GOOGLE_3D_TILES_FALLBACK_ATTRIBUTION)
    setError(undefined)
    setAttempt(0)
  }, [startingViewState])

  const handleTileError = useCallback<NonNullable<Tile3DLayerProps['onTileError']>>(
    (_tile, first, second) => {
      setError(tileErrorText(first, second))
    },
    [],
  )

  const layer = useMemo(
    () =>
      new Tile3DLayer({
        id: `google-photorealistic-buildings-${company.id}-${attempt}`,
        data: GOOGLE_PHOTOREALISTIC_3D_TILES_ROOT_URL,
        loadOptions: {
          fetch: {
            headers: {
              'X-GOOG-API-KEY': apiKey,
            },
          },
        },
        onTilesetLoad: (tileset) => {
          setAttribution(extractTilesetAttribution(tileset))
        },
        onTileError: handleTileError,
      }),
    [apiKey, attempt, company.id, handleTileError],
  )

  const updateViewState = useCallback(
    (update: (current: CameraViewState) => CameraViewState) => {
      setViewState((current) => update(current))
    },
    [],
  )

  const zoomBy = useCallback(
    (amount: number) => {
      updateViewState((current) => ({
        ...current,
        zoom: clamp(current.zoom + amount, MIN_ZOOM, MAX_ZOOM),
      }))
    },
    [updateViewState],
  )

  const resetView = useCallback(() => setViewState(startingViewState), [startingViewState])

  const retry = useCallback(() => {
    setError(undefined)
    setAttribution(GOOGLE_3D_TILES_FALLBACK_ATTRIBUTION)
    setAttempt((current) => current + 1)
  }, [])

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return

      let handled = true
      switch (event.key) {
        case 'ArrowLeft':
          updateViewState((current) => ({
            ...current,
            bearing: current.bearing - KEYBOARD_ORBIT_STEP,
          }))
          break
        case 'ArrowRight':
          updateViewState((current) => ({
            ...current,
            bearing: current.bearing + KEYBOARD_ORBIT_STEP,
          }))
          break
        case 'ArrowUp':
          updateViewState((current) => ({
            ...current,
            pitch: clamp(current.pitch + KEYBOARD_PITCH_STEP, MIN_PITCH, MAX_PITCH),
          }))
          break
        case 'ArrowDown':
          updateViewState((current) => ({
            ...current,
            pitch: clamp(current.pitch - KEYBOARD_PITCH_STEP, MIN_PITCH, MAX_PITCH),
          }))
          break
        case '+':
        case '=':
          zoomBy(KEYBOARD_ZOOM_STEP)
          break
        case '-':
        case '_':
          zoomBy(-KEYBOARD_ZOOM_STEP)
          break
        case '0':
        case 'Home':
        case 'r':
        case 'R':
          resetView()
          break
        default:
          handled = false
      }

      if (handled) event.preventDefault()
    },
    [resetView, updateViewState, zoomBy],
  )

  const canvas = error ? (
    <div
      className={`flex h-full flex-col items-start justify-center gap-2 bg-destructive/10 p-4 text-destructive ${
        variant === 'compact' ? 'min-h-20' : 'min-h-28'
      }`}
    >
      <p role="alert" className="m-0 text-sm font-medium">{error}</p>
      {variant === 'compact' ? (
        <span className="font-mono text-[9px] tracking-[0.08em] uppercase">Activate to retry</span>
      ) : (
        <Button type="button" size="sm" variant="destructive" onClick={retry}>
          Retry 3D preview
        </Button>
      )}
    </div>
  ) : (
    <div
      data-testid="3d-canvas-surface"
      className={`relative h-full overflow-hidden bg-secondary ${
        variant === 'compact' ? 'pointer-events-none min-h-20' : 'pointer-events-auto min-h-28'
      }`}
    >
      <DeckGL
        viewState={viewState}
        controller={
          variant === 'compact'
            ? false
            : {
                dragMode: 'rotate',
                dragPan: true,
                dragRotate: true,
                inertia: false,
                keyboard: false,
                scrollZoom: { smooth: false },
                touchRotate: true,
              }
        }
        layers={[layer]}
        useDevicePixels={cappedDevicePixelRatio()}
        onViewStateChange={(parameters) => {
          const next = parameters.viewState as MapViewState
          setViewState((current) => ({
            ...current,
            longitude: next.longitude,
            latitude: next.latitude,
            zoom: clamp(next.zoom, MIN_ZOOM, MAX_ZOOM),
            bearing: next.bearing ?? current.bearing,
            pitch: clamp(next.pitch ?? current.pitch, MIN_PITCH, MAX_PITCH),
          }))
        }}
        onError={(deckError) => setError(rawErrorText(deckError))}
      />
    </div>
  )

  if (variant === 'compact') {
    return (
      <button
        type="button"
        aria-label={
          error
            ? `Retry 3D preview for ${company.name}`
            : `Explore 3D view of ${company.name} at ${company.office.address}`
        }
        className="block w-full overflow-hidden rounded-lg bg-card text-left text-card-foreground ring-1 ring-ink/10 outline-none focus-visible:ring-3 focus-visible:ring-primary"
        onClick={error ? retry : onActivate}
      >
        <div className="h-20">{canvas}</div>
        <TilesAttribution attribution={attribution} />
      </button>
    )
  }

  return (
    <section
      role="region"
      tabIndex={0}
      aria-label={`Interactive 3D view of ${company.name} at ${company.office.address}`}
      aria-describedby={`three-d-help-${company.id}`}
      className="w-full overflow-hidden rounded-xl bg-card text-card-foreground ring-1 ring-ink/10 outline-none focus-visible:ring-3 focus-visible:ring-primary"
      onKeyDown={handleKeyDown}
    >
      <div className="relative aspect-video">
        {canvas}
        {!error ? (
          <div className="absolute top-2 right-2 z-10 flex gap-1 rounded-lg bg-background/90 p-1 shadow-sm ring-1 ring-border backdrop-blur-sm">
            <Button type="button" size="icon-sm" variant="secondary" aria-label="Zoom in" onClick={() => zoomBy(KEYBOARD_ZOOM_STEP)}>
              <PlusIcon data-icon="inline-start" aria-hidden="true" />
            </Button>
            <Button type="button" size="icon-sm" variant="secondary" aria-label="Zoom out" onClick={() => zoomBy(-KEYBOARD_ZOOM_STEP)}>
              <MinusIcon data-icon="inline-start" aria-hidden="true" />
            </Button>
            <Button type="button" size="icon-sm" variant="secondary" aria-label="Reset 3D view" onClick={resetView}>
              <RotateCcwIcon data-icon="inline-start" aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </div>
      <div className="flex min-h-8 items-center justify-between gap-2 border-t border-ink/10 bg-ink">
        <TilesAttribution attribution={attribution} className="flex-1" />
        <Button
          type="button"
          size="xs"
          variant="secondary"
          className="mr-1 shrink-0"
          onClick={onActivate}
        >
          <CameraIcon data-icon="inline-start" aria-hidden="true" />
          Open Street View
        </Button>
      </div>
      <p id={`three-d-help-${company.id}`} className="sr-only">
        Use arrow keys to orbit, plus and minus to zoom, and Home, zero, or R to reset the view.
      </p>
    </section>
  )
}
