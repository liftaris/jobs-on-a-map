import ChevronDownIcon from 'lucide-react/dist/esm/icons/chevron-down.mjs'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import type { Company } from '@/data/types'
import { companyAnchorText } from '@/data/company-anchor'
import { cn } from '@/lib/utils'
import { OfficeAddressConfidence } from './office-address-confidence'

function initials(value: string): string {
  return value.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()
}

export type CompanyGroupHeaderProps = {
  company: Company
  jobCount: number
  expanded: boolean
  selected: boolean
  onToggle: () => void
  onHighlight: (companyId?: string) => void
}

export function CompanyGroupHeader({
  company,
  jobCount,
  expanded,
  selected,
  onToggle,
  onHighlight,
}: CompanyGroupHeaderProps) {
  const office = company.location.office

  return (
    <header
      data-company-header={company.id}
      className={cn(
        '@container/company-header sticky top-0 z-10 rounded-t-[inherit] border-b border-border/70 bg-card/95 backdrop-blur-md',
        selected && 'bg-accent/95',
      )}
    >
      <button
        type="button"
        data-job-list-navigation-item
        data-job-list-navigation-target
        aria-expanded={expanded}
        aria-controls={`company-jobs-${company.id}`}
        className="grid w-full min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-t-[inherit] px-3 py-3 text-left text-foreground outline-none transition-colors hover:bg-muted/55 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none @sm/company-header:grid-cols-[auto_minmax(0,1fr)_auto_auto]"
        onClick={onToggle}
        onPointerEnter={() => onHighlight(company.id)}
        onPointerLeave={(event) => {
          if (!event.currentTarget.contains(document.activeElement)) onHighlight(undefined)
        }}
        onFocus={() => onHighlight(company.id)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) onHighlight(undefined)
        }}
      >
        <Avatar className="row-span-2 size-9 shrink-0 rounded-lg bg-background ring-1 ring-border @sm/company-header:row-span-1">
          <AvatarImage className="object-contain p-1" src={company.logoPath} alt="" />
          <AvatarFallback className="rounded-lg font-mono text-[10px]">
            {initials(company.name)}
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1">
          <span
            id={`company-${company.id}`}
            className="block truncate text-sm font-semibold text-foreground"
          >
            {company.name}
          </span>
          <span
            className={cn(
              'flex min-w-0 items-center gap-1.5 text-xs',
              selected ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            <span className="min-w-0 truncate">{companyAnchorText(company)}</span>
            {office === undefined ? null : (
              <OfficeAddressConfidence
                confidenceLevel={office.confidenceLevel}
                className="shrink-0"
              />
            )}
          </span>
        </span>
        <Badge
          variant="secondary"
          className="col-start-2 row-start-2 shrink-0 justify-self-start font-mono text-[10px] @sm/company-header:col-start-3 @sm/company-header:row-start-1"
        >
          {jobCount} {jobCount === 1 ? 'job' : 'jobs'}
        </Badge>
        <span
          aria-hidden="true"
          className={cn(
            'col-start-3 row-span-2 row-start-1 size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none @sm/company-header:col-start-4 @sm/company-header:row-span-1',
            !expanded && '-rotate-90',
          )}
        >
          <ChevronDownIcon className="size-4" />
        </span>
      </button>
    </header>
  )
}
