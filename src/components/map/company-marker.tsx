import { useEffect, useState, type KeyboardEventHandler } from 'react'

import type { Company } from '@/data/types'
import { cn } from '@/lib/utils'

type CompanyMarkerProps = {
  company: Company
  jobCount: number
  selected?: boolean
  highlighted?: boolean
  onSelect: (companyId: string) => void
  onHighlight: (companyId?: string) => void
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>
}

function companyMonogram(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[^a-z0-9]/gi, ''))
    .filter(Boolean)

  if (words.length > 1) {
    return `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? ''}`.toUpperCase()
  }

  return (words[0]?.slice(0, 2) || '?').toUpperCase()
}

export function CompanyMarker({
  company,
  jobCount,
  selected = false,
  highlighted = false,
  onSelect,
  onHighlight,
  onKeyDown,
}: CompanyMarkerProps) {
  const [logoFailed, setLogoFailed] = useState(false)
  const active = selected || highlighted
  const accessibleName = `${company.name}, ${jobCount} open jobs, ${company.office.address}`

  useEffect(() => {
    setLogoFailed(false)
  }, [company.logoPath])

  return (
    <button
      type="button"
      aria-label={accessibleName}
      aria-pressed={selected}
      data-company-marker-id={company.id}
      data-active={active ? 'true' : 'false'}
      className={cn(
        'group relative flex h-11 min-w-11 items-center gap-1 rounded-xl border border-border/80 bg-card p-px pr-1 text-card-foreground shadow-lg shadow-background/30 outline-none',
        'transition-[box-shadow,transform,width] duration-150 ease-out motion-reduce:transition-none',
        'hover:-translate-y-0.5 hover:border-ring focus-visible:-translate-y-0.5 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
        'active:translate-y-0',
        active && 'border-ring ring-2 ring-ring/40',
      )}
      onClick={() => onSelect(company.id)}
      onFocus={() => onHighlight(company.id)}
      onBlur={() => onHighlight(undefined)}
      onPointerEnter={() => onHighlight(company.id)}
      onPointerLeave={(event) => {
        if (document.activeElement !== event.currentTarget) onHighlight(undefined)
      }}
      onKeyDown={onKeyDown}
    >
      <span
        aria-hidden="true"
        className="grid size-[42px] shrink-0 place-items-center overflow-hidden rounded-[10px] bg-muted font-mono text-xs font-bold tracking-wide text-muted-foreground"
      >
        {logoFailed ? (
          companyMonogram(company.name)
        ) : (
          <img
            src={company.logoPath}
            alt=""
            className="size-full bg-card object-contain p-1.5"
            draggable={false}
            onError={() => setLogoFailed(true)}
          />
        )}
      </span>

      {selected ? (
        <span
          aria-hidden="true"
          className="max-w-40 truncate px-2.5 pr-3 text-left text-xs font-semibold whitespace-nowrap"
        >
          {company.name}
        </span>
      ) : null}

      <span
        aria-hidden="true"
        className="pointer-events-none grid h-7 min-w-7 shrink-0 place-items-center rounded-lg bg-primary px-1.5 font-mono text-[10px] leading-none font-bold tabular-nums text-primary-foreground"
      >
        {jobCount}
      </span>
    </button>
  )
}
