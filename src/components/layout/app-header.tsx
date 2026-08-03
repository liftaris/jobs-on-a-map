import { Badge } from '@/components/ui/badge'

export type AppHeaderProps = {
  resultCount: number
  companyCount: number
  capturedAt: string
}

function formatCapturedAt(value: string): string {
  const date = new Date(`${value}T12:00:00`)
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

export function AppHeader({ resultCount, companyCount, capturedAt }: AppHeaderProps) {
  return (
    <header className="flex h-16 items-center justify-between border-b border-border bg-background/95 px-4 backdrop-blur-xl lg:h-[72px] lg:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/40 bg-primary/10 font-mono text-sm font-bold tracking-[-0.08em] text-primary">
          JM
        </div>
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <h1 className="truncate text-base font-semibold tracking-[-0.025em] text-foreground lg:text-lg">
              Job on a Map
            </h1>
            <Badge variant="outline" className="hidden border-primary/25 font-mono text-[9px] text-primary sm:inline-flex">
              NYC / 01
            </Badge>
          </div>
          <p className="truncate font-mono text-[9px] tracking-[0.1em] uppercase text-muted-foreground">
            Manhattan technology openings
          </p>
        </div>
      </div>
      <div className="flex items-center gap-4">
        <div className="hidden text-right font-mono text-[9px] leading-4 tracking-[0.08em] uppercase text-muted-foreground md:block">
          <span className="block text-foreground">Snapshot {formatCapturedAt(capturedAt)}</span>
          Canonical links retained
        </div>
        <div className="text-right font-mono">
          <strong className="block text-sm font-semibold text-primary lg:text-base">{resultCount}</strong>
          <span className="block text-[8px] tracking-[0.1em] uppercase text-muted-foreground">
            {resultCount === 1 ? 'job' : 'jobs'} · {companyCount} co.
          </span>
        </div>
      </div>
    </header>
  )
}
