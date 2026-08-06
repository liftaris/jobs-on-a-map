import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Company } from '@/data/types'

const runtimeConfigState = vi.hoisted(() => ({
  value: {
    status: 'ready',
    config: {
      apiKey: 'production-secret-key',
      mapId: 'production-map-id',
      testMode: false,
    },
  } as
    | {
        status: 'ready'
        config:
          | { apiKey: string; mapId: string; testMode: false }
          | { apiKey?: string; mapId?: string; testMode: true }
      }
    | { status: 'error'; error: Error },
}))

const deckMockState = vi.hoisted(() => ({
  moduleLoads: 0,
  deckProps: [] as Array<Record<string, unknown>>,
  layerProps: [] as Array<Record<string, unknown>>,
}))

vi.mock('@/lib/google-maps-config', () => ({
  get googleMapsConfig() {
    return runtimeConfigState.value
  },
}))

vi.mock('@deck.gl/react', () => {
  deckMockState.moduleLoads += 1

  return {
    default: (props: Record<string, unknown> & { children?: ReactNode }) => {
      deckMockState.deckProps.push(props)
      return <div data-testid="deckgl-renderer">{props.children}</div>
    },
  }
})

vi.mock('@deck.gl/geo-layers', () => ({
  Tile3DLayer: class Tile3DLayerMock {
    readonly props: Record<string, unknown>

    constructor(props: Record<string, unknown>) {
      this.props = props
      deckMockState.layerProps.push(props)
    }
  },
}))

import {
  GOOGLE_PHOTOREALISTIC_3D_TILES_ROOT_URL,
  PhotorealisticBuildingPreview,
} from './photorealistic-building-preview'

const company: Company = {
  id: 'acme-labs',
  name: 'Acme Labs',
  domain: 'acme.example',
  logoPath: '/logos/acme-labs.png',
  office: {
    label: 'Manhattan HQ',
    address: '123 Broadway, New York, NY',
    latitude: 40.747,
    longitude: -73.987,
  },
}

type ObserverRecord = {
  callback: IntersectionObserverCallback
  targets: Element[]
}

let observers: ObserverRecord[] = []

function latestDeckProps() {
  const props = deckMockState.deckProps.at(-1)
  expect(props).toBeDefined()
  return props as Record<string, unknown>
}

function latestLayerProps() {
  const props = deckMockState.layerProps.at(-1)
  expect(props).toBeDefined()
  return props as Record<string, unknown>
}

function revealPreview() {
  act(() => {
    for (const observer of observers) {
      for (const target of observer.targets) {
        observer.callback(
          [{ isIntersecting: true, target } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        )
      }
    }
  })
}

beforeEach(() => {
  observers = []
  deckMockState.deckProps = []
  deckMockState.layerProps = []
  runtimeConfigState.value = {
    status: 'ready',
    config: {
      apiKey: 'production-secret-key',
      mapId: 'production-map-id',
      testMode: false,
    },
  }

  Object.defineProperty(window, 'devicePixelRatio', {
    configurable: true,
    value: 3,
  })

  vi.stubGlobal(
    'IntersectionObserver',
    class IntersectionObserverMock {
      private readonly record: ObserverRecord

      constructor(callback: IntersectionObserverCallback) {
        this.record = { callback, targets: [] }
        observers.push(this.record)
      }

      observe(target: Element) {
        this.record.targets.push(target)
      }

      unobserve() {}
      disconnect() {}
      takeRecords() {
        return []
      }
      readonly root = null
      readonly rootMargin = '0px'
      readonly thresholds = [0]
    },
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PhotorealisticBuildingPreview', () => {
  it('keeps Deck lazy until visible and sends the production key only in fetch headers', async () => {
    const user = userEvent.setup()
    const onActivate = vi.fn()
    const consoleSpies = [
      vi.spyOn(console, 'log').mockImplementation(() => undefined),
      vi.spyOn(console, 'info').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
    ]

    render(
      <PhotorealisticBuildingPreview
        company={company}
        onActivate={onActivate}
      />,
    )

    expect(screen.getByTestId('3d-preview-fallback')).toBeVisible()
    expect(screen.getByTestId('3d-preview-fallback')).toHaveClass('h-20')
    expect(screen.queryByTestId('deckgl-renderer')).not.toBeInTheDocument()
    expect(deckMockState.moduleLoads).toBe(0)
    expect(deckMockState.deckProps).toHaveLength(0)
    expect(deckMockState.layerProps).toHaveLength(0)

    revealPreview()

    const renderer = await screen.findByTestId('deckgl-renderer')
    const previewButton = screen.getByRole('button', {
      name: 'Explore 3D view of Acme Labs at 123 Broadway, New York, NY',
    })
    const layerProps = latestLayerProps()

    expect(previewButton).toContainElement(renderer)
    expect(previewButton.querySelectorAll('button')).toHaveLength(0)
    await user.click(previewButton)
    expect(onActivate).toHaveBeenCalledOnce()
    expect(screen.getByTestId('3d-canvas-surface')).toHaveClass('pointer-events-none')
    expect(screen.getByTestId('3d-canvas-surface')).toHaveClass('min-h-20')
    expect(latestDeckProps().controller).toBe(false)
    expect(latestDeckProps().viewState).toMatchObject({
      longitude: company.office.longitude,
      latitude: company.office.latitude,
      zoom: 14.75,
      bearing: -25,
      pitch: 50,
    })
    expect(latestDeckProps()).not.toHaveProperty('onViewStateChange')
    expect(latestDeckProps().useDevicePixels).toBe(1.5)

    expect(layerProps.data).toBe(GOOGLE_PHOTOREALISTIC_3D_TILES_ROOT_URL)
    expect(GOOGLE_PHOTOREALISTIC_3D_TILES_ROOT_URL).toBe(
      'https://tile.googleapis.com/v1/3dtiles/root.json',
    )
    expect(new URL(layerProps.data as string).search).toBe('')
    expect(layerProps.loadOptions).toEqual({
      fetch: {
        headers: {
          'X-GOOG-API-KEY': 'production-secret-key',
        },
      },
    })

    expect(document.body.innerHTML).not.toContain('production-secret-key')
    expect(document.body.textContent).not.toContain('production-secret-key')
    for (const spy of consoleSpies) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain('production-secret-key')
    }
  })

  it('renders only one compact root without expanded interaction controls', async () => {
    const { container } = render(
      <PhotorealisticBuildingPreview company={company} onActivate={vi.fn()} />,
    )

    expect(container.querySelectorAll('[data-3d-preview-root="compact"]')).toHaveLength(1)
    expect(container.querySelectorAll('[data-3d-preview-root="expanded"]')).toHaveLength(0)

    revealPreview()
    await screen.findByTestId('deckgl-renderer')

    expect(
      screen.queryByRole('region', { name: /Interactive 3D view/i }),
    ).not.toBeInTheDocument()
    for (const name of ['Zoom in', 'Zoom out', 'Reset 3D view', 'Open Street View']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
    expect(screen.queryByText(/Use arrow keys to orbit/i)).not.toBeInTheDocument()
  })

  it('uses a deterministic zero-network placeholder in test mode without rendering Deck', () => {
    const onActivate = vi.fn()
    runtimeConfigState.value = {
      status: 'ready',
      config: {
        apiKey: 'must-not-be-used',
        mapId: 'must-not-be-used',
        testMode: true,
      },
    }
    const fetchSpy = vi.fn()
    const moduleLoadsBeforeRender = deckMockState.moduleLoads
    vi.stubGlobal('fetch', fetchSpy)

    render(
      <PhotorealisticBuildingPreview
        company={company}
        onActivate={onActivate}
      />,
    )
    revealPreview()

    expect(screen.getByTestId('3d-preview-test-placeholder')).toBeVisible()
    expect(screen.getByTestId('3d-preview-test-placeholder')).toHaveClass('h-20')
    expect(screen.queryByTestId('deckgl-renderer')).not.toBeInTheDocument()
    expect(deckMockState.moduleLoads).toBe(moduleLoadsBeforeRender)
    expect(deckMockState.deckProps).toHaveLength(0)
    expect(deckMockState.layerProps).toHaveLength(0)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(document.body.innerHTML).not.toContain('must-not-be-used')
    fireEvent.click(screen.getByRole('button', {
      name: 'Explore 3D view of Acme Labs at 123 Broadway, New York, NY',
    }))
    expect(onActivate).toHaveBeenCalledOnce()
  })

  it('keeps runtime configuration errors local without loading Deck', () => {
    const configurationError = new Error('Map Tiles API configuration is unavailable.')
    runtimeConfigState.value = { status: 'error', error: configurationError }
    const moduleLoadsBeforeRender = deckMockState.moduleLoads

    render(
      <PhotorealisticBuildingPreview
        company={company}
        onActivate={vi.fn()}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(configurationError.message)
    expect(screen.getByLabelText('3D preview unavailable for Acme Labs')).toBeVisible()
    expect(screen.queryByTestId('deckgl-renderer')).not.toBeInTheDocument()
    expect(deckMockState.moduleLoads).toBe(moduleLoadsBeforeRender)
  })

  it('renders plain, deduplicated tileset attribution with a visible Google fallback', async () => {
    render(
      <PhotorealisticBuildingPreview
        company={company}
        onActivate={vi.fn()}
      />,
    )
    revealPreview()
    await screen.findByTestId('deckgl-renderer')

    expect(screen.getByTestId('3d-tiles-attribution')).toHaveTextContent('Google')

    act(() => {
      const onTilesetLoad = latestLayerProps().onTilesetLoad as (tileset: unknown) => void
      onTilesetLoad({
        asset: { copyright: 'Google 3D imagery' },
        attributions: ['<a href="https://google.com">Google</a>', 'Google'],
        credits: {
          attributions: [{ html: '<strong>NYC aerial imagery</strong>' }],
        },
      })
    })

    const attribution = screen.getByTestId('3d-tiles-attribution')
    expect(attribution).toHaveTextContent(
      'Google 3D imagery · Google · NYC aerial imagery',
    )
    expect(attribution.querySelector('a')).not.toBeInTheDocument()
    expect(attribution).not.toHaveTextContent('<a')
  })

  it('keeps raw tile and Deck errors local and retries without activation or duplicate renderers', async () => {
    const user = userEvent.setup()
    const onActivate = vi.fn()

    render(
      <PhotorealisticBuildingPreview
        company={company}
        onActivate={onActivate}
      />,
    )
    revealPreview()
    await screen.findByTestId('deckgl-renderer')

    const firstLayerProps = latestLayerProps()
    act(() => {
      const onTileError = firstLayerProps.onTileError as (
        tile: unknown,
        url: string,
        message: string,
      ) => void
      onTileError(
        {},
        'https://tile.googleapis.com/v1/3dtiles/building.glb',
        '503 raw tile failure',
      )
    })

    expect(screen.getByRole('alert')).toHaveTextContent('503 raw tile failure')
    expect(screen.queryByTestId('deckgl-renderer')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Retry 3D preview for Acme Labs' }))

    await waitFor(() => expect(screen.getByTestId('deckgl-renderer')).toBeVisible())
    expect(onActivate).not.toHaveBeenCalled()
    expect(deckMockState.layerProps).toHaveLength(2)
    expect(deckMockState.deckProps).toHaveLength(2)
    expect(latestLayerProps().id).not.toBe(firstLayerProps.id)
    expect(screen.getAllByTestId('deckgl-renderer')).toHaveLength(1)

    const secondLayerProps = latestLayerProps()
    act(() => {
      const onError = latestDeckProps().onError as (error: unknown) => void
      onError(new Error('WebGL raw Deck failure'))
    })

    expect(screen.getByRole('alert')).toHaveTextContent('WebGL raw Deck failure')
    expect(screen.queryByTestId('deckgl-renderer')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Retry 3D preview for Acme Labs' }))

    await waitFor(() => expect(screen.getByTestId('deckgl-renderer')).toBeVisible())
    expect(onActivate).not.toHaveBeenCalled()
    expect(deckMockState.layerProps).toHaveLength(3)
    expect(deckMockState.deckProps).toHaveLength(3)
    expect(latestLayerProps().id).not.toBe(secondLayerProps.id)
    expect(screen.getAllByTestId('deckgl-renderer')).toHaveLength(1)
  })
})
