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
          <h3 id="related-jobs-title" className="text-sm font-semibold text-ink">
            Other jobs at this location
          </h3>
          <p className="mt-0.5 text-xs leading-5 text-paper-subtle">
            {company.name} roles attached to {company.office.address}
          </p>
        </div>
        <Badge variant="outline" className="shrink-0 border-ink/15 font-mono text-ink">
          {jobs.length}
        </Badge>
      </div>
      {jobs.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          {jobs.map((job) => (
            <Button
              key={job.id}
              variant="ghost"
              className="h-auto w-full justify-between gap-3 whitespace-normal border border-ink/8 bg-paper-muted/45 px-3 py-2.5 text-left text-ink hover:bg-paper-muted"
              onClick={() => onSelectJob(job)}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium leading-5">{job.title}</span>
                <span className="mt-1 flex min-w-0 items-center gap-1.5 font-mono text-[9px] tracking-[0.06em] uppercase text-paper-subtle">
                  <span className="truncate">{job.locationLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">{formatPublished(job.publishedAt)}</span>
                </span>
              </span>
              <ChevronRightIcon data-icon="inline-end" aria-hidden="true" />
            </Button>
          ))}
        </div>
      ) : (
        <p className="rounded-lg bg-paper-muted/45 p-3 text-sm text-paper-subtle">
          No other listings from this company are in the snapshot.
        </p>
      )}
    </section>
  )
}
