import type { MapViewState } from '@deck.gl/core'
import { Tile3DLayer, type Tile3DLayerProps } from '@deck.gl/geo-layers'
import DeckGL from '@deck.gl/react'
import { useCallback, useEffect, useMemo, useState } from 'react'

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
  onActivate: () => void
}

function initialViewState(longitude: number, latitude: number): CameraViewState {
  return {
    longitude,
    latitude,
    zoom: 14.75,
    bearing: -25,
    pitch: 50,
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
  return Math.min(1.5, Math.max(1, window.devicePixelRatio || 1))
}

export default function PhotorealisticBuildingRenderer({
  apiKey,
  company,
  onActivate,
}: PhotorealisticBuildingRendererProps) {
  const viewState = useMemo(
    () => initialViewState(
      company.office.longitude,
      company.office.latitude,
    ),
    [company.office.latitude, company.office.longitude],
  )
  const [attribution, setAttribution] = useState(GOOGLE_3D_TILES_FALLBACK_ATTRIBUTION)
  const [error, setError] = useState<string>()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    setAttribution(GOOGLE_3D_TILES_FALLBACK_ATTRIBUTION)
    setError(undefined)
    setAttempt(0)
  }, [company.id, viewState])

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

  const retry = useCallback(() => {
    setError(undefined)
    setAttribution(GOOGLE_3D_TILES_FALLBACK_ATTRIBUTION)
    setAttempt((current) => current + 1)
  }, [])

  const canvas = error ? (
    <div className="flex h-full min-h-20 flex-col items-start justify-center gap-2 bg-destructive/10 p-4 text-destructive">
      <p role="alert" className="m-0 text-sm font-medium">{error}</p>
      <span className="font-mono text-[9px] tracking-[0.08em] uppercase">
        Activate to retry
      </span>
    </div>
  ) : (
    <div
      data-testid="3d-canvas-surface"
      className="pointer-events-none relative h-full min-h-20 overflow-hidden bg-secondary"
    >
      <DeckGL
        viewState={viewState}
        controller={false}
        layers={[layer]}
        useDevicePixels={cappedDevicePixelRatio()}
        onError={(deckError) => setError(rawErrorText(deckError))}
      />
    </div>
  )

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
