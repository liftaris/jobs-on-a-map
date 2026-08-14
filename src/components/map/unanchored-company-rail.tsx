import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react'

import type { Company, CompanyWithJobs } from '@/data/types'
import { cn } from '@/lib/utils'

import { companyMonogram } from './company-monogram'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

export type UnanchoredCompanyRailProps = {
  groups: CompanyWithJobs[]
  selectedCompanyId?: string
  onSelectCompany: (companyId: string) => void
  onHighlightCompany: (companyId?: string) => void
}

function useReducedMotion(): boolean {
  const [reducedMotion, setReducedMotion] = useState(
    () => globalThis.matchMedia?.(REDUCED_MOTION_QUERY).matches ?? false,
  )

  useEffect(() => {
    const media = globalThis.matchMedia?.(REDUCED_MOTION_QUERY)
    if (!media) return
    const update = () => setReducedMotion(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  return reducedMotion
}

function matchingJobText(jobCount: number): string {
  return `${jobCount} matching ${jobCount === 1 ? 'job' : 'jobs'}`
}

function railButtonName(company: Company, jobCount: number): string {
  return `${company.name}, ${matchingJobText(jobCount)}, office address pending`
}

function visibleRailButtons(root: HTMLElement | null): HTMLButtonElement[] {
  return Array.from(
    root?.querySelectorAll<HTMLButtonElement>('[data-unanchored-company-rail-button]') ?? [],
  ).filter((button) => !button.hidden && !button.disabled)
}

function companyMarker(root: HTMLElement, companyId: string): HTMLButtonElement | undefined {
  return Array.from(
    root.querySelectorAll<HTMLButtonElement>('[data-company-marker-id]'),
  ).find((button) => button.dataset.companyMarkerId === companyId)
}

function SelectedCompanyName({
  company,
  reducedMotion,
  top,
}: {
  company: Company
  reducedMotion: boolean
  top: number
}) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const [measurement, setMeasurement] = useState({ overflow: false, travel: 0 })

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    const measure = () => {
      const travel = Math.max(0, viewport.scrollWidth - viewport.clientWidth)
      const overflow = travel > 0.5
      setMeasurement((current) =>
        current.overflow === overflow && current.travel === travel
          ? current
          : { overflow, travel },
      )
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [company.name])

  const marqueeActive = measurement.overflow && !reducedMotion
  const marqueeStyle = {
    '--unanchored-company-name-travel': `${measurement.travel}px`,
  } as CSSProperties

  return (
    <div
      aria-hidden="true"
      data-unanchored-company-name={company.id}
      data-name-overflow={measurement.overflow ? 'true' : 'false'}
      data-marquee-active={marqueeActive ? 'true' : 'false'}
      data-reduced-motion={reducedMotion ? 'true' : 'false'}
      className="pointer-events-none absolute z-20 flex h-11 items-center rounded-l-xl border border-r-0 border-border/90 bg-card/95 pl-3 text-left text-xs font-semibold text-card-foreground shadow-lg backdrop-blur-sm"
      style={{
        top,
        right: 'calc(100% - 0.375rem)',
        width: 'var(--unanchored-company-name-width, 11rem)',
      }}
    >
      <div
        ref={viewportRef}
        data-unanchored-company-name-viewport
        className="min-w-0 flex-1 overflow-hidden whitespace-nowrap"
      >
        <span
          className={cn(
            'inline-block min-w-max pr-3',
            marqueeActive && 'unanchored-company-name-marquee',
          )}
          style={marqueeStyle}
        >
          {company.name}
        </span>
      </div>
    </div>
  )
}

export function UnanchoredCompanyRail({
  groups,
  selectedCompanyId,
  onSelectCompany,
  onHighlightCompany,
}: UnanchoredCompanyRailProps) {
  const unanchoredGroups = useMemo(
    () => groups.filter(({ company }) => company.location.state === 'unanchored'),
    [groups],
  )
  const reducedMotion = useReducedMotion()
  const railRef = useRef<HTMLElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const workspaceRef = useRef<HTMLElement | null>(null)
  const selectedButtonRef = useRef<HTMLButtonElement | null>(null)
  const focusedCompanyIdRef = useRef<string | undefined>(undefined)
  const pointerCompanyIdRef = useRef<string | undefined>(undefined)
  const publishedHighlightIdRef = useRef<string | undefined>(undefined)
  const previousCompanyIdsRef = useRef(unanchoredGroups.map(({ company }) => company.id))
  const [failedLogoPathByCompany, setFailedLogoPathByCompany] = useState(
    () => new Map<string, string>(),
  )
  const [selectedNameTop, setSelectedNameTop] = useState(0)

  const selectedGroup = unanchoredGroups.find(
    ({ company }) => company.id === selectedCompanyId,
  )

  const publishOwnedHighlight = () => {
    const nextCompanyId = pointerCompanyIdRef.current ?? focusedCompanyIdRef.current
    if (publishedHighlightIdRef.current === nextCompanyId) return
    publishedHighlightIdRef.current = nextCompanyId
    onHighlightCompany(nextCompanyId)
  }

  const updateSelectedNamePosition = () => {
    const rail = railRef.current
    const button = selectedButtonRef.current
    if (!rail || !button) return
    const railRect = rail.getBoundingClientRect()
    const buttonRect = button.getBoundingClientRect()
    const nextTop = buttonRect.top - railRect.top
    setSelectedNameTop((current) => (current === nextTop ? current : nextTop))
  }

  useLayoutEffect(() => {
    const rail = railRef.current
    if (rail && !workspaceRef.current) {
      workspaceRef.current = rail.closest<HTMLElement>('[data-map-workspace]')
    }
    updateSelectedNamePosition()

    const button = selectedButtonRef.current
    if (!rail || !button) return
    const observer = new ResizeObserver(updateSelectedNamePosition)
    observer.observe(rail)
    observer.observe(button)
    return () => observer.disconnect()
  }, [selectedCompanyId, unanchoredGroups])

  useLayoutEffect(() => {
    const previousCompanyIds = previousCompanyIdsRef.current
    const nextCompanyIds = unanchoredGroups.map(({ company }) => company.id)
    previousCompanyIdsRef.current = nextCompanyIds
    const focusedCompanyId = focusedCompanyIdRef.current
    if (
      !focusedCompanyId ||
      selectedCompanyId !== focusedCompanyId ||
      !previousCompanyIds.includes(focusedCompanyId) ||
      nextCompanyIds.includes(focusedCompanyId)
    ) {
      return
    }

    focusedCompanyIdRef.current = undefined
    const previousIndex = previousCompanyIds.indexOf(focusedCompanyId)
    const frame = window.requestAnimationFrame(() => {
      const workspace = workspaceRef.current
      if (!workspace) return
      const marker = companyMarker(workspace, focusedCompanyId)
      if (marker) {
        marker.focus()
        return
      }

      const railButtons = visibleRailButtons(railRef.current)
      const nextRailButton = railButtons[Math.min(previousIndex, railButtons.length - 1)]
      if (nextRailButton) {
        nextRailButton.focus()
        onHighlightCompany(nextRailButton.dataset.unanchoredCompanyRailButton)
        return
      }

      workspace
        .querySelector<HTMLElement>('[aria-label="Job locations map"]')
        ?.focus()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [onHighlightCompany, selectedCompanyId, unanchoredGroups])

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const buttons = visibleRailButtons(railRef.current)
    const currentIndex = buttons.indexOf(event.currentTarget)
    if (currentIndex < 0 || buttons.length === 0) return

    event.preventDefault()
    const direction = event.key === 'ArrowDown' ? 1 : -1
    const nextIndex = (currentIndex + direction + buttons.length) % buttons.length
    buttons[nextIndex]?.focus()
  }

  return (
    <aside
      ref={railRef}
      role="region"
      aria-label="Companies without mapped offices"
      data-unanchored-company-rail
      hidden={unanchoredGroups.length === 0}
      className="relative z-40 h-full min-h-0 w-14 justify-self-end overflow-visible border-y border-r border-border bg-background/90 shadow-[-8px_0_24px_-20px] shadow-foreground/30 backdrop-blur-md"
    >
      <div
        ref={scrollRef}
        className="absolute inset-0 overflow-x-hidden overflow-y-auto pt-28 pb-8 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onScroll={updateSelectedNamePosition}
      >
        <div className="flex min-h-full flex-col items-end gap-2 px-1.5">
          {unanchoredGroups.map(({ company, jobs }) => {
            const selected = company.id === selectedCompanyId
            const failedLogoPath = failedLogoPathByCompany.get(company.id)
            const showMonogram = !company.logoPath || failedLogoPath === company.logoPath

            return (
              <button
                key={company.id}
                ref={selected ? selectedButtonRef : undefined}
                type="button"
                aria-label={railButtonName(company, jobs.length)}
                aria-pressed={selected}
                data-unanchored-company-rail-button={company.id}
                className={cn(
                  'group relative grid size-11 shrink-0 place-items-center rounded-xl border border-border/90 bg-card text-card-foreground shadow-md outline-none',
                  'transition-[box-shadow,transform] duration-150 ease-out motion-reduce:transition-none',
                  'hover:-translate-x-0.5 hover:shadow-lg focus-visible:-translate-x-0.5 focus-visible:ring-3 focus-visible:ring-ring/50',
                  'active:translate-x-0',
                  selected && 'ring-2 ring-primary/50',
                )}
                onClick={() => onSelectCompany(company.id)}
                onFocus={() => {
                  focusedCompanyIdRef.current = company.id
                  publishOwnedHighlight()
                }}
                onBlur={(event) => {
                  if (
                    !(event.relatedTarget instanceof Node) ||
                    !railRef.current?.contains(event.relatedTarget)
                  ) {
                    focusedCompanyIdRef.current = undefined
                    publishOwnedHighlight()
                  }
                }}
                onPointerEnter={() => {
                  pointerCompanyIdRef.current = company.id
                  publishOwnedHighlight()
                }}
                onPointerLeave={() => {
                  if (pointerCompanyIdRef.current === company.id) {
                    pointerCompanyIdRef.current = undefined
                  }
                  publishOwnedHighlight()
                }}
                onKeyDown={handleKeyDown}
              >
                <span
                  aria-hidden="true"
                  className="grid size-9 place-items-center overflow-hidden rounded-lg bg-muted font-mono text-[10px] font-bold tracking-wide text-foreground"
                >
                  {showMonogram ? (
                    companyMonogram(company.name)
                  ) : (
                    <img
                      src={company.logoPath}
                      alt=""
                      draggable={false}
                      className="size-full bg-card object-contain p-1"
                      onError={() => {
                        const failedPath = company.logoPath
                        if (!failedPath) return
                        setFailedLogoPathByCompany((current) => {
                          if (current.get(company.id) === failedPath) return current
                          const next = new Map(current)
                          next.set(company.id, failedPath)
                          return next
                        })
                      }}
                    />
                  )}
                </span>
                <span
                  aria-hidden="true"
                  className="absolute -right-1 -bottom-1 grid min-h-4 min-w-4 place-items-center rounded-full bg-primary px-1 font-mono text-[9px] leading-none font-bold tabular-nums text-primary-foreground ring-2 ring-background"
                >
                  {jobs.length}
                </span>
              </button>
            )
          })}
        </div>
      </div>
      {selectedGroup ? (
        <SelectedCompanyName
          company={selectedGroup.company}
          reducedMotion={reducedMotion}
          top={selectedNameTop}
        />
      ) : null}
    </aside>
  )
}
