import { useEffect, useState, type KeyboardEventHandler } from 'react'

import type { Company } from '@/data/types'
import { companyAnchorText } from '@/data/company-anchor'
import { cn } from '@/lib/utils'
import { companyMonogram } from './company-monogram'

type CompanyMarkerProps = {
  company: Company
  jobCount: number
  selected?: boolean
  highlighted?: boolean
  onSelect: (companyId: string) => void
  onHighlight: (companyId?: string) => void
  onNodeFocus?: (nodeId: string) => void
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>
  nodeId?: string
  tabIndex?: 0 | -1
}

export function CompanyMarker({
  company,
  jobCount,
  selected = false,
  highlighted = false,
  onSelect,
  onHighlight,
  onNodeFocus,
  onKeyDown,
  nodeId = `company:${company.id}`,
  tabIndex = 0,
}: CompanyMarkerProps) {
  const [logoFailed, setLogoFailed] = useState(!company.logoPath)
  const active = selected || highlighted
  const accessibleName = `${company.name}, ${jobCount} open jobs, ${companyAnchorText(company)}`

  useEffect(() => {
    setLogoFailed(!company.logoPath)
  }, [company.logoPath])

  return (
    <button
      type="button"
      aria-label={accessibleName}
      aria-pressed={selected}
      data-company-marker-id={company.id}
      data-map-node-id={nodeId}
      data-active={active ? 'true' : 'false'}
      tabIndex={tabIndex}
      className={cn(
        'group pointer-events-auto relative flex min-h-11 min-w-11 items-center justify-center rounded-xl text-card-foreground outline-none',
        'transition-[box-shadow,transform] duration-150 ease-out motion-reduce:transition-none',
        'hover:-translate-y-0.5 focus-visible:-translate-y-0.5 focus-visible:ring-3 focus-visible:ring-ring/50',
        'active:translate-y-0',
        active && 'ring-2 ring-ring/40',
      )}
      onClick={() => onSelect(company.id)}
      onFocus={() => {
        onNodeFocus?.(nodeId)
        onHighlight(company.id)
      }}
      onBlur={() => onHighlight(undefined)}
      onPointerEnter={() => onHighlight(company.id)}
      onPointerLeave={(event) => {
        if (document.activeElement !== event.currentTarget) onHighlight(undefined)
      }}
      onKeyDown={onKeyDown}
    >
      <span
        aria-hidden="true"
        data-marker-logo
        className="grid size-7 shrink-0 place-items-center overflow-hidden rounded-l-lg border border-border/80 bg-muted font-mono text-xs font-bold tracking-wide text-muted-foreground shadow-lg shadow-background/30"
      >
        {logoFailed ? (
          companyMonogram(company.name)
        ) : (
          <img
            src={company.logoPath}
            alt=""
            className="size-full bg-card object-contain"
            draggable={false}
            onError={() => setLogoFailed(true)}
          />
        )}
      </span>

      {selected ? (
        <span
          aria-hidden="true"
          className="flex h-7 max-w-40 items-center truncate border-y border-border/80 bg-card px-2.5 text-left text-xs font-semibold whitespace-nowrap"
        >
          {company.name}
        </span>
      ) : null}

      <span
        aria-hidden="true"
        data-marker-count
        className="pointer-events-none grid h-7 min-w-7 shrink-0 place-items-center rounded-r-lg bg-primary px-1 font-mono text-xs leading-none font-bold tabular-nums text-primary-foreground shadow-lg shadow-background/30"
      >
        {jobCount}
      </span>
    </button>
  )
}
