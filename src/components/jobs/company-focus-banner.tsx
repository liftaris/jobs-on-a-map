import { XIcon } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useOfficeView } from '@/components/map/office-view-context'
import { PhotorealisticBuildingPreview } from '@/components/three-d'
import type { Company } from '@/data/types'

function initials(value: string): string {
  return value.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()
}

export function CompanyFocusBanner({
  company,
  jobCount,
  onClear,
  show3DPreview = false,
}: {
  company: Company
  jobCount: number
  onClear: () => void
  show3DPreview?: boolean
}) {
  const { openStreetView } = useOfficeView()

  return (
    <header
      data-company-header={company.id}
      className="flex min-w-0 items-start gap-3 border-b border-border/70 bg-background/35 p-3"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Avatar className="size-10 shrink-0 rounded-lg bg-background ring-1 ring-border">
          <AvatarImage className="object-contain p-1" src={company.logoPath} alt="" />
          <AvatarFallback className="rounded-lg font-mono text-[10px]">
            {initials(company.name)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2
              id={`company-${company.id}`}
              className="truncate text-sm font-semibold text-foreground"
            >
              {company.name}
            </h2>
            <Badge variant="secondary" className="shrink-0 font-mono text-[10px]">
              {jobCount} {jobCount === 1 ? 'job' : 'jobs'}
            </Badge>
          </div>
          <p className="mt-0.5 line-clamp-2 text-xs leading-4 text-muted-foreground">
            {company.office.address}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-start gap-1.5">
        {show3DPreview ? (
          <div className="w-20 shrink-0">
            <PhotorealisticBuildingPreview
              company={company}
              variant="compact"
              onActivate={() => openStreetView(company.id)}
            />
          </div>
        ) : null}
        <Button
          aria-label={`Show all companies instead of ${company.name}`}
          title="Show all companies"
          className="shrink-0 bg-background/75 shadow-sm backdrop-blur-sm"
          size="icon-sm"
          variant="outline"
          onClick={onClear}
        >
          <XIcon data-icon="inline-start" aria-hidden="true" />
        </Button>
      </div>
    </header>
  )
}
