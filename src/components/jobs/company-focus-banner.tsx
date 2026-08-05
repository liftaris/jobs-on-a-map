import { XIcon } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
    <Alert className="border-primary/30 bg-primary/10 p-3 text-foreground">
      <div className="flex min-w-0 items-start gap-3 pr-8">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Avatar className="size-8 shrink-0 rounded-md bg-card ring-1 ring-border">
            <AvatarImage className="object-contain p-1" src={company.logoPath} alt="" />
            <AvatarFallback className="rounded-md font-mono text-[9px]">
              {initials(company.name)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <AlertTitle className="flex flex-wrap items-center gap-2">
              Focused on {company.name}
              <Badge variant="secondary" className="font-mono">
                {jobCount} {jobCount === 1 ? 'job' : 'jobs'}
              </Badge>
            </AlertTitle>
            <AlertDescription className="mt-1 truncate text-muted-foreground">
              {company.office.address}
            </AlertDescription>
          </div>
        </div>
        {show3DPreview ? (
          <div className="w-28 shrink-0">
            <PhotorealisticBuildingPreview
              company={company}
              variant="compact"
              onActivate={() => openStreetView(company.id)}
            />
          </div>
        ) : null}
      </div>
      <Button
        aria-label={`Show all companies instead of ${company.name}`}
        className="absolute top-2 right-2"
        size="icon-sm"
        variant="ghost"
        onClick={onClear}
      >
        <XIcon data-icon="inline-start" aria-hidden="true" />
      </Button>
    </Alert>
  )
}
