import { ChevronRightIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { Company, Job } from '@/data/types'

function formatPublished(value?: string): string {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(date)
}

export type RelatedJobListProps = {
  company: Company
  jobs: Job[]
  onSelectJob: (job: Job) => void
}

export function RelatedJobList({ company, jobs, onSelectJob }: RelatedJobListProps) {
  return (
    <section aria-labelledby="related-jobs-title" className="flex min-w-0 flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="related-jobs-title" className="text-sm font-semibold text-foreground">
            Other jobs at this location
          </h3>
          <p className="mt-0.5 text-xs leading-5 text-foreground/70">
            {company.name} roles attached to {company.office.address}
          </p>
        </div>
        <Badge variant="outline" className="shrink-0 border-border font-mono text-foreground">
          {jobs.length}
        </Badge>
      </div>
      {jobs.length > 0 ? (
        <ul className="divide-y divide-border/70 border-y border-border/70">
          {jobs.map((job) => (
            <li key={job.id}>
              <Button
                variant="ghost"
                className="h-auto min-w-0 w-full justify-between gap-3 rounded-none px-1 py-2.5 text-left whitespace-normal text-foreground hover:bg-muted/55 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => onSelectJob(job)}
              >
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm font-medium leading-5">{job.title}</span>
                  <span className="mt-1 flex min-w-0 items-center gap-1.5 font-mono text-[9px] tracking-[0.06em] uppercase text-foreground/70">
                    <span className="truncate">{job.locationLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0">{formatPublished(job.publishedAt)}</span>
                  </span>
                </span>
                <ChevronRightIcon data-icon="inline-end" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-2 text-sm text-foreground/70">
          No other listings from this company are in the snapshot.
        </p>
      )}
    </section>
  )
}
