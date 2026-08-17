import { useApiIsLoaded } from '@vis.gl/react-google-maps'
import ChevronLeftIcon from 'lucide-react/dist/esm/icons/chevron-left.mjs'
import ChevronRightIcon from 'lucide-react/dist/esm/icons/chevron-right.mjs'
import { Fragment, useEffect, useState, type ReactNode } from 'react'

import { useMapRuntime } from '@/components/map/map-runtime-context'
import { Button } from '@/components/ui/button'
import type { ExactAnchoredCompany, ExactCompanyOffice } from '@/data/types'

import type { PlacePhotoLookupResult } from './place-photo-client'
import {
  createProductionPlacePhotoDependencies,
  type PlacePhotoCarouselDependencies,
} from './place-photo-carousel-dependencies'

export type PlacePhotoCarouselProps = {
  company: ExactAnchoredCompany
  dependencies?: PlacePhotoCarouselDependencies
}

type ActivePlacePhotoResult = Extract<PlacePhotoLookupResult, { status: 'active' }>

type CarouselResult =
  | { status: 'library-loading' }
  | { status: 'lookup-loading' }
  | { status: 'active'; result: ActivePlacePhotoResult }
  | { status: 'unavailable' }
  | { status: 'error'; error: Error }

type CarouselState = {
  requestIdentity: string
  result: CarouselResult
}

function StateMessage({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex h-full items-center justify-center bg-muted p-4 text-center text-sm font-medium text-muted-foreground @xs/place-photo:p-6"
    >
      {children}
    </div>
  )
}

function ConfigurationError({ error }: { error: Error }) {
  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-1 bg-destructive/10 p-4 text-center text-destructive @xs/place-photo:p-6"
    >
      <p className="m-0 text-sm font-medium">{error.message}</p>
      <p className="m-0 font-mono text-[10px] tracking-[0.08em] uppercase">
        Check the Google Maps runtime configuration and required credentials.
      </p>
    </div>
  )
}

function RequestError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-3 bg-destructive/10 p-4 text-center text-destructive @xs/place-photo:p-6"
    >
      <p className="m-0 text-sm font-medium">{error.message}</p>
      <Button
        type="button"
        className="w-full @xs/place-photo:w-auto"
        size="sm"
        variant="destructive"
        onClick={onRetry}
      >
        Retry Places photos
      </Button>
    </div>
  )
}

function PhotoAttribution({ photo }: {
  photo: ActivePlacePhotoResult['photos'][number]
}) {
  return (
    <div className="min-w-0 text-[11px] leading-4 text-white drop-shadow-sm">
      {photo.authors.length > 0 ? (
        <p className="m-0 min-w-0">
          <span className="text-white/75">Photo by </span>
          {photo.authors.map((author, index) => (
            <Fragment key={`${author.displayName}-${index}`}>
              {index > 0 ? <span>, </span> : null}
              {author.uri ? (
                <a
                  className="pointer-events-auto font-medium underline decoration-white/60 underline-offset-2 hover:decoration-white focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                  href={author.uri}
                  target="_blank"
                  rel="noreferrer"
                >
                  {author.displayName}
                </a>
              ) : (
                <span className="font-medium">{author.displayName}</span>
              )}
            </Fragment>
          ))}
        </p>
      ) : null}
      <p className="m-0 text-white/75">Google Places</p>
    </div>
  )
}

function ActiveCarousel({
  activeIndex,
  onActiveIndexChange,
  result,
}: {
  activeIndex: number
  onActiveIndexChange: (index: number) => void
  result: ActivePlacePhotoResult
}) {
  const photoCount = result.photos.length
  const boundedIndex = Math.min(activeIndex, Math.max(0, photoCount - 1))
  const photo = result.photos[boundedIndex]

  if (!photo) {
    return <StateMessage>Google Places photos unavailable for this office address.</StateMessage>
  }

  const position = boundedIndex + 1

  return (
    <div className="relative h-full w-full bg-ink">
      <img
        className="h-full w-full object-cover"
        src={photo.uri}
        alt={`Google Places photo of ${result.placeName}, photo ${position} of ${photoCount}`}
        loading="lazy"
        decoding="async"
      />

      {photoCount > 1 ? (
        <div className="pointer-events-none absolute inset-x-2 top-1/2 z-10 flex -translate-y-1/2 items-center justify-between">
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className="pointer-events-auto size-11 rounded-full border-white/25 bg-ink/75 text-white shadow-lg hover:bg-ink/90 focus-visible:border-white focus-visible:ring-white/60"
            aria-label="Previous photo"
            disabled={boundedIndex === 0}
            onClick={() => onActiveIndexChange(boundedIndex - 1)}
          >
            <ChevronLeftIcon aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="icon"
            className="pointer-events-auto size-11 rounded-full border-white/25 bg-ink/75 text-white shadow-lg hover:bg-ink/90 focus-visible:border-white focus-visible:ring-white/60"
            aria-label="Next photo"
            disabled={boundedIndex === photoCount - 1}
            onClick={() => onActiveIndexChange(boundedIndex + 1)}
          >
            <ChevronRightIcon aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex min-w-0 items-end justify-between gap-2 bg-gradient-to-t from-ink/95 via-ink/70 to-transparent px-2 pb-2 pt-10 @xs/place-photo:gap-3 @xs/place-photo:px-3 @xs/place-photo:pb-3 @xs/place-photo:pt-12">
        <PhotoAttribution photo={photo} />
        <span className="shrink-0 rounded-full bg-ink/75 px-2 py-1 font-mono text-[11px] font-medium text-white tabular-nums">
          {position} / {photoCount}
        </span>
      </div>
    </div>
  )
}

function ProductionPlacePhotoCarousel({
  company,
  dependencies,
  office,
}: {
  company: ExactAnchoredCompany
  dependencies: PlacePhotoCarouselDependencies
  office: ExactCompanyOffice
}) {
  const { apiIsLoaded, loadPlacesLibrary: loadLibrary, lookup } = dependencies
  const [attempt, setAttempt] = useState(0)
  const [activeIndex, setActiveIndex] = useState(0)
  const { address, latitude, longitude } = office
  const requestIdentity = JSON.stringify([
    company.id,
    company.name,
    address,
    latitude,
    longitude,
    attempt,
  ])
  const [carouselState, setCarouselState] = useState<CarouselState>({
    requestIdentity,
    result: { status: 'library-loading' },
  })

  useEffect(() => {
    setCarouselState({
      requestIdentity,
      result: { status: 'library-loading' },
    })

    if (!apiIsLoaded) return

    const controller = new AbortController()

    queueMicrotask(() => {
      if (controller.signal.aborted) return

      void (async () => {
        try {
          const places = await loadLibrary('places')
          if (controller.signal.aborted) return

          setCarouselState({
            requestIdentity,
            result: { status: 'lookup-loading' },
          })

          const result = await lookup({
            companyName: company.name,
            address,
            latitude,
            longitude,
            places,
          })
          if (controller.signal.aborted) return

          if (result.status === 'active') {
            setActiveIndex(0)
            setCarouselState({
              requestIdentity,
              result: { status: 'active', result },
            })
          } else {
            setCarouselState({
              requestIdentity,
              result: { status: 'unavailable' },
            })
          }
        } catch (cause) {
          if (!controller.signal.aborted) {
            const error = cause instanceof Error ? cause : new Error(String(cause))
            setCarouselState({
              requestIdentity,
              result: { status: 'error', error },
            })
          }
        }
      })()
    })

    return () => controller.abort()
  }, [
    address,
    apiIsLoaded,
    company.name,
    latitude,
    loadLibrary,
    longitude,
    lookup,
    requestIdentity,
  ])

  const result: CarouselResult =
    carouselState.requestIdentity === requestIdentity
      ? carouselState.result
      : { status: 'library-loading' }

  if (result.status === 'library-loading') {
    return <StateMessage>Loading Google Places photo library…</StateMessage>
  }

  if (result.status === 'lookup-loading') {
    return <StateMessage>Looking up Google Places photos…</StateMessage>
  }

  if (result.status === 'active') {
    return (
      <ActiveCarousel
        activeIndex={activeIndex}
        onActiveIndexChange={setActiveIndex}
        result={result.result}
      />
    )
  }

  if (result.status === 'unavailable') {
    return <StateMessage>Google Places photos unavailable for this office address.</StateMessage>
  }

  return (
    <RequestError
      error={result.error}
      onRetry={() => setAttempt((currentAttempt) => currentAttempt + 1)}
    />
  )
}

function ConnectedProductionPlacePhotoCarousel({
  company,
  office,
}: {
  company: ExactAnchoredCompany
  office: ExactCompanyOffice
}) {
  const apiIsLoaded = useApiIsLoaded()
  const dependencies = createProductionPlacePhotoDependencies(apiIsLoaded)

  return (
    <ProductionPlacePhotoCarousel
      company={company}
      dependencies={dependencies}
      office={office}
    />
  )
}

export function PlacePhotoCarousel({
  company,
  dependencies,
}: PlacePhotoCarouselProps) {
  const runtime = useMapRuntime()
  let content: ReactNode

  if (runtime.status === 'error') {
    content = <ConfigurationError error={runtime.error} />
  } else if (runtime.testMode) {
    content = (
      <div
        data-testid="place-photo-test-placeholder"
        className="paper-grid flex aspect-video w-full items-center justify-center bg-muted p-4 text-center text-sm font-medium text-muted-foreground @xs/place-photo:p-6"
      >
        Google Places photo test preview for {company.name}
      </div>
    )
  } else {
    content = dependencies ? (
      <ProductionPlacePhotoCarousel
        company={company}
        dependencies={dependencies}
        office={company.location.office}
      />
    ) : (
      <ConnectedProductionPlacePhotoCarousel
        company={company}
        office={company.location.office}
      />
    )
  }

  return (
    <section
      data-place-photo-root
      aria-label={`Google Places photos for ${company.name}`}
      className="@container/place-photo aspect-video w-full overflow-hidden rounded-xl bg-card text-card-foreground ring-1 ring-ink/10"
    >
      {content}
    </section>
  )
}
