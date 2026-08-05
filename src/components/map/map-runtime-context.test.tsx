import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { GoogleMapsConfigResult } from '@/lib/google-maps-config'

const apiProviderSpy = vi.hoisted(() => vi.fn())

vi.mock('@vis.gl/react-google-maps', () => ({
  APIProvider: (props: {
    apiKey: string
    children?: ReactNode
    libraries?: string[]
  }) => {
    apiProviderSpy(props)
    return <div data-testid="api-provider">{props.children}</div>
  },
}))

import { GoogleMapsProvider } from './google-maps-provider'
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
  it('wraps a configured production runtime with APIProvider and geometry', () => {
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
    expect(apiProviderSpy).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey, libraries: ['geometry'] }),
    )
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

  it('fails actionably when the runtime hook is used outside its provider', () => {
    expect(() => render(<RuntimeStatus />)).toThrow(
      'useMapRuntime must be used within GoogleMapsProvider.',
    )
  })
})
