import { act, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { GoogleMapsConfigResult } from '@/lib/google-maps-config'

const apiProviderSpy = vi.hoisted(() => vi.fn())

vi.mock('@vis.gl/react-google-maps', () => ({
  AdvancedMarkerAnchorPoint: { BOTTOM: 'BOTTOM', CENTER: 'CENTER' },
  ColorScheme: { LIGHT: 'LIGHT' },
  RenderingType: { VECTOR: 'VECTOR' },
  APIProvider: (props: {
    apiKey: string
    children?: ReactNode
    libraries?: string[]
    onError?: (error: unknown) => void
  }) => {
    apiProviderSpy(props)
    return <div data-testid="api-provider">{props.children}</div>
  },
  Map: ({ children }: { children?: ReactNode }) => (
    <div data-testid="google-map">{children}</div>
  ),
  AdvancedMarker: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  useMap: () => null,
}))

import { GoogleMapsProvider } from './google-maps-provider'
import { JobMap } from './job-map'
import { useMapRuntime } from './map-runtime-context'

function RuntimeStatus() {
  const runtime = useMapRuntime()

  if (runtime.status === 'error') {
    return <output>{`error: ${runtime.error.message}`}</output>
  }

  return <output>{runtime.testMode ? 'test' : 'production'}</output>
}

beforeEach(() => {
  apiProviderSpy.mockClear()
})

describe('Google Maps runtime boundary', () => {
  it('wraps a configured production runtime without preloading optional libraries', () => {
    const apiKey = 'provider-test-key'
    const mapId = 'provider-test-map-id'
    const logSpy = vi.spyOn(console, 'log')
    const config = {
      status: 'ready',
      config: { apiKey, mapId, testMode: false },
    } satisfies GoogleMapsConfigResult

    render(
      <GoogleMapsProvider config={config}>
        <RuntimeStatus />
        <p>Job list survives</p>
      </GoogleMapsProvider>,
    )

    expect(screen.getByTestId('api-provider')).toBeInTheDocument()
    expect(screen.getByText('Job list survives')).toBeInTheDocument()
    expect(screen.getByText('production')).toBeInTheDocument()
    expect(apiProviderSpy).toHaveBeenCalledWith(expect.objectContaining({ apiKey }))
    expect(apiProviderSpy.mock.calls[0]?.[0]).not.toHaveProperty('libraries')
    expect(screen.queryByText(apiKey)).not.toBeInTheDocument()
    expect(screen.queryByText(mapId)).not.toBeInTheDocument()
    expect(logSpy.mock.calls.flat().join(' ')).not.toContain(apiKey)
    expect(logSpy.mock.calls.flat().join(' ')).not.toContain(mapId)
  })

  it('renders children in deterministic test mode without APIProvider', () => {
    const config = {
      status: 'ready',
      config: { testMode: true },
    } satisfies GoogleMapsConfigResult

    render(
      <GoogleMapsProvider config={config}>
        <RuntimeStatus />
        <p>Job list survives</p>
      </GoogleMapsProvider>,
    )

    expect(screen.getByText('Job list survives')).toBeInTheDocument()
    expect(screen.getByText('test')).toBeInTheDocument()
    expect(screen.queryByTestId('api-provider')).not.toBeInTheDocument()
    expect(apiProviderSpy).not.toHaveBeenCalled()
  })

  it('exposes configuration errors through context while preserving children', () => {
    const error = new Error('VITE_GOOGLE_MAPS_API_KEY is required to load Google Maps.')
    const config = { status: 'error', error } satisfies GoogleMapsConfigResult

    render(
      <GoogleMapsProvider config={config}>
        <RuntimeStatus />
        <p>Job list survives</p>
      </GoogleMapsProvider>,
    )

    expect(screen.getByText('Job list survives')).toBeInTheDocument()
    expect(screen.getByText(`error: ${error.message}`)).toBeInTheDocument()
    expect(screen.queryByTestId('api-provider')).not.toBeInTheDocument()
    expect(apiProviderSpy).not.toHaveBeenCalled()
  })

  it('propagates API load failures to JobMap while preserving list children', async () => {
    const loadError = new Error('Google Maps JavaScript API failed to load.')
    const config = {
      status: 'ready',
      config: {
        apiKey: 'provider-test-key',
        mapId: 'provider-test-map-id',
        testMode: false,
      },
    } satisfies GoogleMapsConfigResult

    render(
      <GoogleMapsProvider config={config}>
        <JobMap
          groups={[]}
          onSelectCompany={vi.fn()}
          onClearCompany={vi.fn()}
          onHighlightCompany={vi.fn()}
        />
        <p>Job list survives</p>
      </GoogleMapsProvider>,
    )

    expect(screen.getByRole('status')).toHaveTextContent('Loading map…')
    expect(screen.getByTestId('google-map')).toBeInTheDocument()
    const providerProps = apiProviderSpy.mock.calls[0]?.[0] as
      | { onError?: (error: unknown) => void }
      | undefined

    await act(async () => {
      providerProps?.onError?.(loadError)
    })

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByTestId('google-map')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Map unavailable')
    expect(screen.getByRole('alert')).toHaveTextContent(loadError.message)
    expect(screen.getByText('Job list survives')).toBeInTheDocument()
  })

  it('fails actionably when the runtime hook is used outside its provider', () => {
    expect(() => render(<RuntimeStatus />)).toThrow(
      'useMapRuntime must be used within GoogleMapsProvider.',
    )
  })
})
