import { useEffect, useMemo, useState, type KeyboardEventHandler } from 'react'

import type { CompanyWithJobs } from '@/data/types'
import { cn } from '@/lib/utils'
import { companyMonogram } from './company-monogram'

type CompanyStackMarkerProps = {
  nodeId: string
  members: CompanyWithJobs[]
  expanded: boolean
  tabIndex: 0 | -1
  onExpand: (nodeId: string) => void
  onNodeFocus?: (nodeId: string) => void
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>
}

export function CompanyStackMarker({
  nodeId,
  members,
  expanded,
  tabIndex,
  onExpand,
  onNodeFocus,
  onKeyDown,
}: CompanyStackMarkerProps) {
  const [failedLogos, setFailedLogos] = useState<Set<string>>(
    () => new Set(members.filter(({ company }) => !company.logoPath).map(({ company }) => company.id)),
  )
  const missingLogoIds = useMemo(
    () => members.filter(({ company }) => !company.logoPath).map(({ company }) => company.id),
    [members],
  )
  const accessibleName = useMemo(
    () =>
      `Company stack: ${members
        .map(({ company, jobs }) => `${company.name}, ${jobs.length} open jobs`)
        .join('; ')}`,
    [members],
  )

  useEffect(() => setFailedLogos(new Set(missingLogoIds)), [missingLogoIds])

  return (
    <button
      type="button"
      aria-label={accessibleName}
      aria-expanded={expanded}
      data-map-node-id={nodeId}
      data-stack-marker-id={nodeId}
      tabIndex={tabIndex}
      className={cn(
        'pointer-events-auto grid min-h-11 min-w-11 grid-cols-2 gap-0.5 rounded-xl border border-border/80 bg-card/95 p-1 text-card-foreground shadow-lg shadow-background/30 outline-none',
        'transition-[box-shadow,transform] duration-150 ease-out motion-reduce:transition-none',
        'hover:-translate-y-0.5 focus-visible:-translate-y-0.5 focus-visible:ring-3 focus-visible:ring-ring/50',
      )}
      onClick={() => onExpand(nodeId)}
      onFocus={() => onNodeFocus?.(nodeId)}
      onKeyDown={onKeyDown}
    >
      {members.map(({ company, jobs }) => (
        <span
          key={company.id}
          aria-hidden="true"
          data-stack-member-id={company.id}
          className="flex h-5 min-w-8 items-center overflow-hidden rounded-md border border-border/70 bg-muted"
        >
          <span className="grid size-[18px] shrink-0 place-items-center overflow-hidden bg-card font-mono text-[8px] font-bold tracking-tight text-muted-foreground">
            {failedLogos.has(company.id) ? (
              companyMonogram(company.name)
            ) : (
              <img
                src={company.logoPath}
                alt=""
                className="size-full object-contain"
                draggable={false}
                onError={() =>
                  setFailedLogos((current) => new Set(current).add(company.id))
                }
              />
            )}
          </span>
          <span className="grid h-full min-w-4 flex-1 place-items-center bg-primary px-0.5 font-mono text-[9px] leading-none font-bold tabular-nums text-primary-foreground">
            {jobs.length}
          </span>
        </span>
      ))}
    </button>
  )
}
