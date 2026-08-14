/// <reference types="google.maps" />

import { useMapsLibrary } from '@vis.gl/react-google-maps'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'

import {
  isAnchoredCompanyWithJobs,
  type AnchoredCompanyWithJobs,
  type CompanyOffice,
  type CompanyWithJobs,
} from '@/data/types'
import { JobMap, type JobMapProps } from './job-map'
import { useMapRuntime } from './map-runtime-context'
import { UnanchoredCompanyRail } from './unanchored-company-rail'
import {
  normalizePlaceAttributions,
  resolvePlaceOffice,
  type PlaceDataAttribution,
  type PlaceOfficeDetail,
} from './place-office-resolver'

const PLACE_OFFICE_FIELDS = [
  'displayName',
  'formattedAddress',
  'addressComponents',
  'location',
  'businessStatus',
  'websiteURI',
  'primaryType',
  'types',
  'attributions',
] as const

const MAX_CONCURRENT_PLACE_REQUESTS = 4

export type ResolvedJobMapProps = Omit<JobMapProps, 'groups'> & {
  groups: CompanyWithJobs[]
  onSelectUnanchoredCompany: (companyId: string) => void
}

class PlaceRequestPool {
  private active = 0
  private readonly queue: Array<() => boolean> = []
  private readonly concurrency: number

  constructor(concurrency: number) {
    this.concurrency = concurrency
  }

  run<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let started = false
      let cancelled = false
      const handleAbort = () => {
        if (started || cancelled) return
        cancelled = true
        const queueIndex = this.queue.indexOf(start)
        if (queueIndex >= 0) this.queue.splice(queueIndex, 1)
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      }
      const start = () => {
        if (cancelled || signal.aborted) {
          handleAbort()
          return false
        }

        started = true
        signal.removeEventListener('abort', handleAbort)
        this.active += 1
        void Promise.resolve()
          .then(operation)
          .then(resolve, reject)
          .finally(() => {
            this.active -= 1
            this.drain()
          })
        return true
      }

      signal.addEventListener('abort', handleAbort, { once: true })
      this.queue.push(start)
      this.drain()
    })
  }

  private drain(): void {
    while (this.active < this.concurrency) {
      const start = this.queue.shift()
      if (!start) return
      start()
    }
  }
}

type ResolverState = {
  requestIdentity: string
  officesByCompanyId: ReadonlyMap<string, CompanyOffice>
  attributions: readonly PlaceDataAttribution[]
}

type PlaceTarget = {
  companyId: string
  companyName: string
  companyDomain: string
}

function emptyResolverState(requestIdentity: string): ResolverState {
  return {
    requestIdentity,
    officesByCompanyId: new Map(),
    attributions: [],
  }
}

function normalizedPlaceId(group: AnchoredCompanyWithJobs): string | undefined {
  const placeId = group.company.officePlaceId?.trim()
  return placeId ? placeId : undefined
}

function placeRequestIdentity(groups: readonly AnchoredCompanyWithJobs[]): string {
  return JSON.stringify(
    groups
      .flatMap((group) => {
        const placeId = normalizedPlaceId(group)
        const domain = group.company.domain?.trim()
        if (!placeId || !domain) return []
        const { company } = group
        return [[company.id, company.name, domain, placeId]]
      })
      .toSorted((left, right) => left[0]!.localeCompare(right[0]!)),
  )
}

function targetsByPlaceId(
  groups: readonly AnchoredCompanyWithJobs[],
): ReadonlyMap<string, readonly PlaceTarget[]> {
  const targets = new Map<string, PlaceTarget[]>()
  for (const group of groups) {
    const placeId = normalizedPlaceId(group)
    const domain = group.company.domain?.trim()
    if (!placeId || !domain) continue

    const companyTargets = targets.get(placeId) ?? []
    companyTargets.push({
      companyId: group.company.id,
      companyName: group.company.name,
      companyDomain: domain,
    })
    targets.set(placeId, companyTargets)
  }
  return targets
}

function placeOfficeDetail(place: google.maps.places.Place): PlaceOfficeDetail {
  const location = place.location
  return {
    displayName: place.displayName,
    formattedAddress: place.formattedAddress,
    addressComponents: place.addressComponents?.map((component) => ({
      longText: component.longText,
      shortText: component.shortText,
      types: [...component.types],
    })),
    location: location
      ? { latitude: location.lat(), longitude: location.lng() }
      : location,
    businessStatus: place.businessStatus,
    websiteURI: place.websiteURI,
    primaryType: place.primaryType,
    types: place.types ? [...place.types] : place.types,
  }
}

function placeAttributions(
  place: google.maps.places.Place,
): readonly PlaceDataAttribution[] {
  return normalizePlaceAttributions(
    place.attributions?.map((attribution) => ({
      provider: attribution.provider,
      providerURI: attribution.providerURI,
    })),
  )
}

function mergeAttributions(
  current: readonly PlaceDataAttribution[],
  incoming: readonly PlaceDataAttribution[],
): readonly PlaceDataAttribution[] {
  return normalizePlaceAttributions([...current, ...incoming])
}

function PlaceDataAttributions({
  attributions,
}: {
  attributions: readonly PlaceDataAttribution[]
}) {
  if (attributions.length === 0) return null

  return (
    <aside
      aria-label="Place data attributions"
      className="absolute bottom-7 left-2 z-20 max-w-[calc(100%-1rem)] rounded bg-background/90 px-2 py-1 text-[10px] leading-tight text-foreground shadow-sm backdrop-blur-sm"
    >
      <ul className="flex flex-wrap gap-x-2 gap-y-1">
        {attributions.map((attribution) => (
          <li key={`${attribution.provider}\u0000${attribution.providerURI ?? ''}`}>
            {attribution.providerURI ? (
              <a
                className="underline underline-offset-2"
                href={attribution.providerURI}
                target="_blank"
                rel="noreferrer"
              >
                {attribution.provider}
              </a>
            ) : (
              attribution.provider
            )}
          </li>
        ))}
      </ul>
    </aside>
  )
}

function ProductionResolvedJobMap(props: JobMapProps) {
  const places = useMapsLibrary('places')
  const onResolveOffice = props.onResolveOffice
  const requestIdentity = placeRequestIdentity(props.groups)
  const targets = useMemo(() => targetsByPlaceId(props.groups), [props.groups])
  const evidenceDateRef = useRef(new Date().toISOString().slice(0, 10))
  const ownerRef = useRef<AbortController | null>(null)
  const poolRef = useRef<PlaceRequestPool | null>(null)
  const cacheRef = useRef(new Map<string, Promise<google.maps.places.Place>>())
  const [resolverState, setResolverState] = useState<ResolverState>(() =>
    emptyResolverState(requestIdentity),
  )

  if (!poolRef.current) {
    poolRef.current = new PlaceRequestPool(MAX_CONCURRENT_PLACE_REQUESTS)
  }

  useEffect(() => {
    const owner = new AbortController()
    ownerRef.current = owner
    return () => {
      owner.abort()
      if (ownerRef.current === owner) ownerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!places) return
    const generation = new AbortController()
    const owner = ownerRef.current
    if (!owner) return

    queueMicrotask(() => {
      if (generation.signal.aborted || owner.signal.aborted) return

      for (const [placeId, placeTargets] of targets) {
        let request = cacheRef.current.get(placeId)
        if (!request) {
          request = poolRef.current!.run(async () => {
            const place = new places.Place({ id: placeId })
            const result = await place.fetchFields({ fields: PLACE_OFFICE_FIELDS })
            return result.place
          }, owner.signal)
          cacheRef.current.set(placeId, request)
          void request.catch((error: unknown) => {
            if (
              error instanceof DOMException &&
              error.name === 'AbortError' &&
              cacheRef.current.get(placeId) === request
            ) {
              cacheRef.current.delete(placeId)
            }
          })
        }

        void request.then(
          (place) => {
            if (generation.signal.aborted || owner.signal.aborted) return

            const detail = placeOfficeDetail(place)
            const incomingAttributions = placeAttributions(place)
            const resolvedOffices = new Map<string, CompanyOffice>()
            for (const target of placeTargets) {
              const office = resolvePlaceOffice(detail, {
                companyName: target.companyName,
                companyDomain: target.companyDomain,
                evidenceDate: evidenceDateRef.current,
              })
              if (office) {
                resolvedOffices.set(target.companyId, office)
                onResolveOffice?.(target.companyId, office, placeId)
              }
            }
            if (resolvedOffices.size === 0 && incomingAttributions.length === 0) return

            setResolverState((current) => {
              if (generation.signal.aborted || owner.signal.aborted) return current
              const base =
                current.requestIdentity === requestIdentity
                  ? current
                  : emptyResolverState(requestIdentity)
              const officesByCompanyId = new Map(base.officesByCompanyId)
              for (const [companyId, office] of resolvedOffices) {
                officesByCompanyId.set(companyId, office)
              }
              return {
                requestIdentity,
                officesByCompanyId,
                attributions: mergeAttributions(
                  base.attributions,
                  incomingAttributions,
                ),
              }
            })
          },
          () => undefined,
        )
      }
    })

    return () => generation.abort()
  }, [onResolveOffice, places, requestIdentity, targets])

  const currentState =
    resolverState.requestIdentity === requestIdentity
      ? resolverState
      : emptyResolverState(requestIdentity)
  const resolvedGroups = useMemo(
    () =>
      props.groups.map((group) => {
        const office = currentState.officesByCompanyId.get(group.company.id)
        if (!office) return group
        return {
          ...group,
          company: {
            ...group.company,
            location: { state: 'anchored' as const, office },
          },
        }
      }),
    [currentState.officesByCompanyId, props.groups],
  )

  return (
    <div className="relative h-full min-h-96 w-full">
      <JobMap {...props} groups={resolvedGroups} />
      <PlaceDataAttributions attributions={currentState.attributions} />
    </div>
  )
}

export function ResolvedJobMap({
  groups,
  onSelectUnanchoredCompany,
  ...mapProps
}: ResolvedJobMapProps) {
  const runtime = useMapRuntime()
  const anchoredGroups = useMemo(
    () => groups.filter(isAnchoredCompanyWithJobs),
    [groups],
  )
  const unanchoredCount = groups.length - anchoredGroups.length
  const selectedUnanchoredCompany = groups.some(
    ({ company }) =>
      company.id === mapProps.selectedCompanyId && company.location.state === 'unanchored',
  )
  const anchoredProps: JobMapProps = { ...mapProps, groups: anchoredGroups }
  const hasPlaceIds = anchoredGroups.some((group) => normalizedPlaceId(group) !== undefined)
  const mapSurface =
    runtime.status === 'error' || runtime.testMode || !hasPlaceIds ? (
      <JobMap {...anchoredProps} />
    ) : (
      <ProductionResolvedJobMap {...anchoredProps} />
    )

  return (
    <div
      data-map-workspace
      className="grid h-full min-h-96 w-full min-w-0 grid-cols-1"
      style={
        unanchoredCount > 0
          ? ({
              '--unanchored-company-name-width': 'min(11rem, 32vw)',
              gridTemplateColumns: selectedUnanchoredCompany
                ? 'minmax(0, 1fr) calc(var(--unanchored-company-name-width) + 3.125rem)'
                : 'minmax(0, 1fr) 3.5rem',
            } as CSSProperties)
          : undefined
      }
    >
      <div data-map-canvas-slot className="relative min-h-0 min-w-0">
        {mapSurface}
      </div>
      <UnanchoredCompanyRail
        groups={groups}
        selectedCompanyId={mapProps.selectedCompanyId}
        onSelectCompany={onSelectUnanchoredCompany}
        onHighlightCompany={mapProps.onHighlightCompany}
      />
    </div>
  )
}
