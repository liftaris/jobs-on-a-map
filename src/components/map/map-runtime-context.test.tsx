import { act, render, screen } from '@testing-library/react'
import type { APIProviderProps } from '@vis.gl/react-google-maps'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { GoogleMapsConfigResult } from '@/lib/google-maps-config'

import { GoogleMapsProvider } from './google-maps-provider'
import { JobMap, type JobMapGoogleAdapter } from './job-map'
import { useMapRuntime } from './map-runtime-context'

let apiProviderRenderCount = 0
let receivedApiProviderProps: APIProviderProps | undefined

function TestApiProvider(props: APIProviderProps) {
  apiProviderRenderCount += 1
  receivedApiProviderProps = props
  return <div data-testid="api-provider">{props.children}</div>
}

const testGoogleAdapter: JobMapGoogleAdapter = {
  CameraController: () => null,
  MapCanvas: ({ children }) => (
    <div data-testid="google-map">{children}</div>
  ),
  Marker: ({ children }) => <div>{children}</div>,
  StreetViewController: () => null,
  useViewport: () => null,
}

function RuntimeStatus() {
  const runtime = useMapRuntime()

  if (runtime.status === 'error') {
    return <output>{`error: ${runtime.error.message}`}</output>
  }

  return <output>{runtime.testMode ? 'test' : 'production'}</output>
}

beforeEach(() => {
  apiProviderRenderCount = 0
  receivedApiProviderProps = undefined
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
      <GoogleMapsProvider apiProvider={TestApiProvider} config={config}>
        <RuntimeStatus />
        <p>Job list survives</p>
      </GoogleMapsProvider>,
    )

    expect(screen.getByTestId('api-provider')).toBeInTheDocument()
    expect(screen.getByText('Job list survives')).toBeInTheDocument()
    expect(screen.getByText('production')).toBeInTheDocument()
    expect(apiProviderRenderCount).toBe(1)
    expect(receivedApiProviderProps?.apiKey).toBe(apiKey)
    expect(receivedApiProviderProps?.libraries).toBeUndefined()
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
      <GoogleMapsProvider apiProvider={TestApiProvider} config={config}>
        <RuntimeStatus />
        <p>Job list survives</p>
      </GoogleMapsProvider>,
    )

    expect(screen.getByText('Job list survives')).toBeInTheDocument()
    expect(screen.getByText('test')).toBeInTheDocument()
    expect(screen.queryByTestId('api-provider')).not.toBeInTheDocument()
    expect(apiProviderRenderCount).toBe(0)
  })

  it('exposes configuration errors through context while preserving children', () => {
    const error = new Error('VITE_GOOGLE_MAPS_API_KEY is required to load Google Maps.')
    const config = { status: 'error', error } satisfies GoogleMapsConfigResult

    render(
      <GoogleMapsProvider apiProvider={TestApiProvider} config={config}>
        <RuntimeStatus />
        <p>Job list survives</p>
      </GoogleMapsProvider>,
    )

    expect(screen.getByText('Job list survives')).toBeInTheDocument()
    expect(screen.getByText(`error: ${error.message}`)).toBeInTheDocument()
    expect(screen.queryByTestId('api-provider')).not.toBeInTheDocument()
    expect(apiProviderRenderCount).toBe(0)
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
      <GoogleMapsProvider apiProvider={TestApiProvider} config={config}>
        <JobMap
          googleAdapter={testGoogleAdapter}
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
    const onLoadError = receivedApiProviderProps?.onError
    if (!onLoadError) throw new Error('Test API provider did not receive an error handler')

    await act(async () => {
      onLoadError(loadError)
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
