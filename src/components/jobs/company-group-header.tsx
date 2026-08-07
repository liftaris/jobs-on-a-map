import { ChevronDownIcon } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import type { Company } from '@/data/types'
import { companyAnchorText } from '@/data/company-anchor'
import { cn } from '@/lib/utils'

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
  return (
    <header
      data-company-header={company.id}
      className={cn(
        'sticky top-0 z-10 rounded-t-[inherit] border-b border-border/70 bg-card/95 backdrop-blur-md',
        selected && 'bg-accent/95',
      )}
    >
      <button
        type="button"
        data-job-list-navigation-item
        data-job-list-navigation-target
        aria-expanded={expanded}
        aria-controls={`company-jobs-${company.id}`}
        className="flex w-full min-w-0 items-center gap-3 rounded-t-[inherit] px-3 py-3 text-left text-foreground outline-none transition-colors hover:bg-muted/55 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none"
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
        <Avatar className="size-9 shrink-0 rounded-lg bg-background ring-1 ring-border">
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
          <span className="block truncate text-xs text-muted-foreground">
            {companyAnchorText(company)}
          </span>
        </span>
        <Badge variant="secondary" className="shrink-0 font-mono text-[10px]">
          {jobCount} {jobCount === 1 ? 'job' : 'jobs'}
        </Badge>
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none',
            !expanded && '-rotate-90',
          )}
        />
      </button>
    </header>
  )
}
