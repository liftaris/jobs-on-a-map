import { cn } from '@/lib/utils'

export type CompanyLocationPointProps = {
  companyId: string
  active: boolean
}

export function CompanyLocationPoint({ companyId, active }: CompanyLocationPointProps) {
  return (
    <span
      aria-hidden="true"
      data-company-location-point={companyId}
      className={cn(
        'pointer-events-none block size-2 rounded-full border border-background bg-foreground/60 shadow-sm ring-1 ring-foreground/20',
        active && 'bg-primary ring-2 ring-primary/35',
      )}
    />
  )
}
