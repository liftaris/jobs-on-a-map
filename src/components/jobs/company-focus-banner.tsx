import { XIcon } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { Company } from '@/data/types'

function initials(value: string): string {
  return value.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()
}

export function CompanyFocusBanner({
  company,
  jobCount,
  onClear,
}: {
  company: Company
  jobCount: number
  onClear: () => void
}) {
  return (
    <Alert className="border-primary/30 bg-primary/10 p-3 text-foreground">
      <Avatar className="size-8 rounded-md bg-card ring-1 ring-border">
        <AvatarImage className="object-contain p-1" src={company.logoPath} alt="" />
        <AvatarFallback className="rounded-md font-mono text-[9px]">
          {initials(company.name)}
        </AvatarFallback>
      </Avatar>
      <AlertTitle className="flex flex-wrap items-center gap-2 pr-8">
        Focused on {company.name}
        <Badge variant="secondary" className="font-mono">
          {jobCount} {jobCount === 1 ? 'job' : 'jobs'}
        </Badge>
      </AlertTitle>
      <AlertDescription className="pr-9 text-muted-foreground">
        {company.office.address}
      </AlertDescription>
      <Button
        aria-label={`Show all companies instead of ${company.name}`}
        className="absolute top-2 right-2"
        size="icon-sm"
        variant="ghost"
        onClick={onClear}
      >
        <XIcon aria-hidden="true" />
      </Button>
    </Alert>
  )
}
