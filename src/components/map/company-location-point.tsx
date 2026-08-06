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
        'pointer-events-none block size-2.5 rounded-full border-2 border-background bg-foreground/75 shadow-sm ring-1 ring-foreground/25',
        active && 'bg-primary ring-2 ring-primary/35',
      )}
    />
  )
}
