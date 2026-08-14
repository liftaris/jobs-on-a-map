import { act, render, screen, waitFor } from '@testing-library/react'
import { Activity, StrictMode, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AnchoredCompanyWithJobs, CompanyWithJobs } from '@/data/types'
import type { MapRuntimeContextValue } from './map-runtime-context'

const mapsMock = vi.hoisted(() => ({
  library: null as google.maps.PlacesLibrary | null,
  useMapsLibrary: vi.fn(),
  constructPlace: vi.fn(),
  fetchFields: vi.fn(),
}))

vi.mock('@vis.gl/react-google-maps', () => ({
  useMapsLibrary: (name: string) => mapsMock.useMapsLibrary(name),
}))

vi.mock('./job-map', () => ({
  JobMap: ({ groups }: { groups: AnchoredCompanyWithJobs[] }) => (
    <section data-testid="job-map">
      {groups.map((group) => (
        <output
          key={group.company.id}
          data-testid={`office-${group.company.id}`}
          data-kind={group.company.location.office.kind}
          data-latitude={group.company.location.office.latitude}
          data-longitude={group.company.location.office.longitude}
          data-place-id={group.company.officePlaceId}
        >
          {group.company.location.office.kind === 'exact'
            ? group.company.location.office.address
            : group.company.location.office.label}
        </output>
      ))}
    </section>
  ),
}))

import { MapRuntimeContext } from './map-runtime-context'
import { ResolvedJobMap } from './resolved-job-map'

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function makeGroup({
  id,
  name = `Company ${id}`,
  domain = `${id}.example`,
  placeId = `place-${id}`,
}: {
  id: string
  name?: string
  domain?: string
  placeId?: string
}): CompanyWithJobs {
  return {
    company: {
      id,
      name,
      domain,
      ...(placeId ? { officePlaceId: placeId } : {}),
      location: {
        state: 'anchored',
        office: {
          kind: 'borough-centroid',
          confidence: 'borough',
          label: 'Manhattan',
          address: null,
          borough: 'manhattan',
          latitude: 40.7831,
          longitude: -73.9712,
          evidenceDate: '2026-08-10',
        },
      },
    },
    jobs: [],
  }
}

function makeUnanchoredGroup(id: string): CompanyWithJobs {
  return {
    company: {
      id,
      name: `Company ${id}`,
      location: { state: 'unanchored' },
    },
    jobs: [],
  } as CompanyWithJobs
}

function validPlace(
  group: CompanyWithJobs,
  {
    latitude = 40.708,
    longitude = -74.012,
    attributions = [],
  }: {
    latitude?: number
    longitude?: number
    attributions?: Array<{ provider: string | null; providerURI: string | null }>
  } = {},
): google.maps.places.Place {
  return {
    displayName: `${group.company.name} New York`,
    formattedAddress: '123 Broadway, New York, NY 10006, USA',
    addressComponents: [
      { longText: '123', shortText: '123', types: ['street_number'] },
      { longText: 'Broadway', shortText: 'Broadway', types: ['route'] },
      { longText: 'Manhattan', shortText: 'Manhattan', types: ['sublocality_level_1'] },
      { longText: 'New York', shortText: 'New York', types: ['locality'] },
      { longText: 'New York', shortText: 'NY', types: ['administrative_area_level_1'] },
      { longText: 'United States', shortText: 'US', types: ['country'] },
    ],
    location: { lat: () => latitude, lng: () => longitude },
    businessStatus: 'OPERATIONAL',
    websiteURI: `https://www.${group.company.domain}/`,
    primaryType: 'corporate_office',
    types: ['corporate_office', 'point_of_interest', 'establishment'],
    attributions,
  } as unknown as google.maps.places.Place
}

function installPlacesLibrary(
  fetchFields: (
    id: string,
    request: google.maps.places.FetchFieldsRequest,
  ) => Promise<{ place: google.maps.places.Place }>,
): void {
  class PlaceStub {
    readonly id: string

    constructor({ id }: google.maps.places.PlaceOptions) {
      if (!id) throw new Error('Synthetic Place ID is required')
      this.id = id
      mapsMock.constructPlace(id)
    }

    fetchFields(request: google.maps.places.FetchFieldsRequest) {
      return mapsMock.fetchFields(this.id, request)
    }
  }

  mapsMock.fetchFields.mockImplementation(fetchFields)
  mapsMock.library = {
    Place: PlaceStub,
  } as unknown as google.maps.PlacesLibrary
}

const productionRuntime: MapRuntimeContextValue = {
  status: 'ready',
  testMode: false,
  mapId: 'production-map-id',
}

const callbacks = {
  onSelectCompany: vi.fn(),
  onSelectUnanchoredCompany: vi.fn(),
  onClearCompany: vi.fn(),
  onHighlightCompany: vi.fn(),
  onResolveOffice: vi.fn(),
}

function resolvedMap(
  groups: CompanyWithJobs[],
  runtime: MapRuntimeContextValue = productionRuntime,
): ReactNode {
  return (
    <MapRuntimeContext value={runtime}>
      <ResolvedJobMap groups={groups} {...callbacks} />
    </MapRuntimeContext>
  )
}

beforeEach(() => {
  mapsMock.library = null
  mapsMock.useMapsLibrary.mockReset()
  mapsMock.useMapsLibrary.mockImplementation(() => mapsMock.library)
  mapsMock.constructPlace.mockReset()
  mapsMock.fetchFields.mockReset()
  for (const callback of Object.values(callbacks)) callback.mockReset()
})

describe('ResolvedJobMap', () => {
  it('passes only anchored companies to map rendering and Place resolution', async () => {
    const anchored = makeGroup({ id: 'anchored' })
    const unanchored = makeUnanchoredGroup('unanchored')
    installPlacesLibrary(() => Promise.reject(new Error('provider unavailable')))

    render(resolvedMap([unanchored, anchored]))

    expect(screen.queryByTestId('office-unanchored')).not.toBeInTheDocument()
    expect(screen.getByTestId('office-anchored')).toHaveAttribute('data-kind', 'borough-centroid')
    const rail = screen.getByRole('region', { name: 'Companies without mapped offices' })
    expect(rail).toHaveAttribute('data-unanchored-company-rail')
    expect(
      screen.getByRole('button', {
        name: 'Company unanchored, 0 matching jobs, office address pending',
      }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Company anchored.*office address pending/ })).toBeNull()
    await waitFor(() => expect(mapsMock.fetchFields).toHaveBeenCalledOnce())
    expect(mapsMock.constructPlace).toHaveBeenCalledWith('place-anchored')
  })

  it('renders the centroid immediately, then immutably refines it and exposes safe attribution', async () => {
    const group = makeGroup({ id: 'acme', name: 'Acme Labs', domain: 'acme.example' })
    const original = structuredClone(group)
    const lookup = deferred<{ place: google.maps.places.Place }>()
    installPlacesLibrary(() => lookup.promise)

    render(resolvedMap([group]))

    expect(screen.getByTestId('office-acme')).toHaveAttribute('data-kind', 'borough-centroid')
    expect(screen.getByTestId('office-acme')).toHaveAttribute('data-latitude', '40.7831')
    await waitFor(() => expect(mapsMock.fetchFields).toHaveBeenCalledOnce())
    expect(mapsMock.fetchFields.mock.calls[0]?.[1]).toEqual({
      fields: [
        'displayName',
        'formattedAddress',
        'addressComponents',
        'location',
        'businessStatus',
        'websiteURI',
        'primaryType',
        'types',
        'attributions',
      ],
    })

    await act(async () => {
      lookup.resolve({
        place: validPlace(group, {
          attributions: [
            { provider: 'Open Data Partner', providerURI: 'https://data.example/source' },
          ],
        }),
      })
      await lookup.promise
    })

    await waitFor(() => {
      expect(screen.getByTestId('office-acme')).toHaveAttribute('data-kind', 'exact')
    })
    expect(screen.getByTestId('office-acme')).toHaveTextContent(
      '123 Broadway, New York, NY 10006, USA',
    )
    expect(screen.getByTestId('office-acme')).toHaveAttribute('data-place-id', 'place-acme')
    expect(callbacks.onResolveOffice).toHaveBeenCalledWith(
      'acme',
      expect.objectContaining({
        kind: 'exact',
        address: '123 Broadway, New York, NY 10006, USA',
      }),
      'place-acme',
    )
    expect(screen.getByRole('complementary', { name: 'Place data attributions' })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open Data Partner' })).toHaveAttribute(
      'href',
      'https://data.example/source',
    )
    expect(group).toEqual(original)
  })

  it('deduplicates a shared Place ID and makes one request in a logical StrictMode mount', async () => {
    const lookup = deferred<{ place: google.maps.places.Place }>()
    const groups = [
      makeGroup({ id: 'acme-east', name: 'Acme', domain: 'acme.example', placeId: 'shared' }),
      makeGroup({ id: 'acme-west', name: 'Acme', domain: 'acme.example', placeId: 'shared' }),
    ]
    installPlacesLibrary(() => lookup.promise)

    render(<StrictMode>{resolvedMap(groups)}</StrictMode>)

    await waitFor(() => expect(mapsMock.fetchFields).toHaveBeenCalledOnce())
    expect(mapsMock.constructPlace).toHaveBeenCalledOnce()
    expect(mapsMock.constructPlace).toHaveBeenCalledWith('shared')

    await act(async () => {
      lookup.resolve({ place: validPlace(groups[0]!) })
      await lookup.promise
    })
  })

  it('runs distinct Place IDs in parallel with at most four fetches active', async () => {
    const groups = Array.from({ length: 7 }, (_, index) => makeGroup({ id: `company-${index}` }))
    const lookups = new Map(
      groups.map((group) => [
        group.company.officePlaceId!,
        deferred<{ place: google.maps.places.Place }>(),
      ]),
    )
    let active = 0
    let maximumActive = 0
    installPlacesLibrary((id) => {
      active += 1
      maximumActive = Math.max(maximumActive, active)
      return lookups.get(id)!.promise.finally(() => {
        active -= 1
      })
    })

    render(resolvedMap(groups))

    await waitFor(() => expect(mapsMock.fetchFields).toHaveBeenCalledTimes(4))
    expect(maximumActive).toBe(4)

    await act(async () => {
      const first = groups[0]!
      lookups.get(first.company.officePlaceId!)!.resolve({ place: validPlace(first) })
      await lookups.get(first.company.officePlaceId!)!.promise
    })
    await waitFor(() => expect(mapsMock.fetchFields).toHaveBeenCalledTimes(5))
    expect(maximumActive).toBe(4)

    await act(async () => {
      for (const group of groups.slice(1)) {
        lookups.get(group.company.officePlaceId!)!.resolve({ place: validPlace(group) })
      }
      await Promise.all([...lookups.values()].map(({ promise }) => promise))
    })
    await waitFor(() => expect(mapsMock.fetchFields).toHaveBeenCalledTimes(7))
    expect(maximumActive).toBe(4)
  })

  it('requeues a pre-start request after Activity hides and restores the mounted map', async () => {
    const groups = Array.from({ length: 5 }, (_, index) => makeGroup({ id: `activity-${index}` }))
    const lookups = new Map(
      groups.map((group) => [
        group.company.officePlaceId!,
        deferred<{ place: google.maps.places.Place }>(),
      ]),
    )
    installPlacesLibrary((id) => lookups.get(id)!.promise)
    const view = (mode: 'visible' | 'hidden') => (
      <MapRuntimeContext value={productionRuntime}>
        <Activity mode={mode}>
          <ResolvedJobMap groups={groups} {...callbacks} />
        </Activity>
      </MapRuntimeContext>
    )

    const { rerender } = render(view('visible'))
    await waitFor(() => expect(mapsMock.fetchFields).toHaveBeenCalledTimes(4))

    rerender(view('hidden'))
    await act(() => Promise.resolve())
    rerender(view('visible'))
    await act(() => Promise.resolve())
    expect(mapsMock.fetchFields).toHaveBeenCalledTimes(4)

    const first = groups[0]!
    await act(async () => {
      lookups.get(first.company.officePlaceId!)!.resolve({ place: validPlace(first) })
      await lookups.get(first.company.officePlaceId!)!.promise
    })

    await waitFor(() => expect(mapsMock.fetchFields).toHaveBeenCalledTimes(5))
    expect(mapsMock.constructPlace).toHaveBeenCalledWith(groups[4]!.company.officePlaceId)
  })

  it('applies independent valid results as each Place request resolves', async () => {
    const alpha = makeGroup({ id: 'alpha' })
    const beta = makeGroup({ id: 'beta' })
    const alphaLookup = deferred<{ place: google.maps.places.Place }>()
    const betaLookup = deferred<{ place: google.maps.places.Place }>()
    installPlacesLibrary((id) => (id === 'place-alpha' ? alphaLookup.promise : betaLookup.promise))

    render(resolvedMap([alpha, beta]))
    await waitFor(() => expect(mapsMock.fetchFields).toHaveBeenCalledTimes(2))

    await act(async () => {
      alphaLookup.resolve({ place: validPlace(alpha, { latitude: 40.71 }) })
      await alphaLookup.promise
    })
    await waitFor(() => expect(screen.getByTestId('office-alpha')).toHaveAttribute('data-kind', 'exact'))
    expect(screen.getByTestId('office-alpha')).toHaveAttribute('data-latitude', '40.71')
    expect(screen.getByTestId('office-beta')).toHaveAttribute('data-kind', 'borough-centroid')

    await act(async () => {
      betaLookup.resolve({ place: validPlace(beta, { latitude: 40.72 }) })
      await betaLookup.promise
    })
    await waitFor(() => expect(screen.getByTestId('office-beta')).toHaveAttribute('data-kind', 'exact'))
    expect(screen.getByTestId('office-beta')).toHaveAttribute('data-latitude', '40.72')
  })

  it('keeps the checked-in centroid when the provider rejects', async () => {
    const group = makeGroup({ id: 'acme' })
    installPlacesLibrary(() => Promise.reject(new Error('provider unavailable')))

    render(resolvedMap([group]))

    await waitFor(() => expect(mapsMock.fetchFields).toHaveBeenCalledOnce())
    await act(() => Promise.resolve())
    expect(screen.getByTestId('office-acme')).toHaveAttribute('data-kind', 'borough-centroid')
    expect(screen.queryByRole('complementary', { name: 'Place data attributions' })).toBeNull()
  })

  it('ignores late results from changed props while resolving the current Place independently', async () => {
    const oldGroup = makeGroup({ id: 'old' })
    const newGroup = makeGroup({ id: 'new' })
    const oldLookup = deferred<{ place: google.maps.places.Place }>()
    const newLookup = deferred<{ place: google.maps.places.Place }>()
    installPlacesLibrary((id) => (id === 'place-old' ? oldLookup.promise : newLookup.promise))

    const { rerender } = render(resolvedMap([oldGroup]))
    await waitFor(() => expect(mapsMock.fetchFields).toHaveBeenCalledTimes(1))

    rerender(resolvedMap([newGroup]))
    expect(screen.getByTestId('office-new')).toHaveAttribute('data-kind', 'borough-centroid')
    await waitFor(() => expect(mapsMock.fetchFields).toHaveBeenCalledTimes(2))

    await act(async () => {
      newLookup.resolve({ place: validPlace(newGroup, { latitude: 40.72 }) })
      await newLookup.promise
    })
    await waitFor(() => expect(screen.getByTestId('office-new')).toHaveAttribute('data-kind', 'exact'))

    await act(async () => {
      oldLookup.resolve({
        place: validPlace(oldGroup, {
          latitude: 40.7,
          attributions: [{ provider: 'Stale Provider', providerURI: 'https://stale.example/' }],
        }),
      })
      await oldLookup.promise
    })
    expect(screen.getByTestId('office-new')).toHaveAttribute('data-kind', 'exact')
    expect(screen.getByTestId('office-new')).toHaveAttribute('data-latitude', '40.72')
    expect(screen.queryByText('Stale Provider')).toBeNull()
  })

  it('keeps centroids without constructing a Place while the Places library is unavailable', async () => {
    const group = makeGroup({ id: 'acme' })

    render(resolvedMap([group]))
    await act(() => Promise.resolve())

    expect(mapsMock.useMapsLibrary).toHaveBeenCalledWith('places')
    expect(mapsMock.constructPlace).not.toHaveBeenCalled()
    expect(mapsMock.fetchFields).not.toHaveBeenCalled()
    expect(screen.getByTestId('office-acme')).toHaveAttribute('data-kind', 'borough-centroid')
  })

  it.each([
    [
      'test mode',
      { status: 'ready', testMode: true } satisfies MapRuntimeContextValue,
      [makeGroup({ id: 'acme' })],
    ],
    ['no Place IDs', productionRuntime, [makeGroup({ id: 'acme', placeId: '' })]],
    [
      'configuration failure',
      { status: 'error', testMode: false, error: new Error('missing config') } satisfies MapRuntimeContextValue,
      [makeGroup({ id: 'acme' })],
    ],
  ])('makes zero Places hook or SDK calls in the %s preflight branch', (_label, runtime, groups) => {
    render(resolvedMap(groups, runtime))

    expect(mapsMock.useMapsLibrary).not.toHaveBeenCalled()
    expect(mapsMock.constructPlace).not.toHaveBeenCalled()
    expect(mapsMock.fetchFields).not.toHaveBeenCalled()
  })
})
