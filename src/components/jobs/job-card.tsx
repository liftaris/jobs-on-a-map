import {
  ArrowUpRightIcon,
  Building2Icon,
  ChevronRightIcon,
  Clock3Icon,
  MapPinIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Company, Job } from '@/data/types'

function postingAge(publishedAt: string | undefined, capturedAt: string): string {
  if (!publishedAt) return 'Snapshot'
  const published = new Date(publishedAt)
  const captured = new Date(`${capturedAt}T23:59:59Z`)
  if (Number.isNaN(published.getTime()) || Number.isNaN(captured.getTime())) return 'Snapshot'

  const days = Math.max(0, Math.floor((captured.getTime() - published.getTime()) / 86_400_000))
  if (days === 0) return 'Today'
  if (days < 7) return `${days}d`
  if (days < 35) return `${Math.floor(days / 7)}w`
  return `${Math.floor(days / 30)}mo`
}

export type JobCardProps = {
  job: Job
  company: Company
  onSelect: (job: Job) => void
  onHighlight: (companyId?: string) => void
}

export function JobCard({ job, company, onSelect, onHighlight }: JobCardProps) {
  return (
    <article
      data-job-row={job.id}
      className="relative min-w-0 cursor-pointer px-3 py-3 text-foreground [contain-intrinsic-size:auto_164px] [content-visibility:auto] transition-colors duration-150 hover:bg-muted/55 focus-within:bg-muted/45 focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring motion-reduce:transition-none"
      onClick={(event) => {
        if ((event.target as HTMLElement).closest('a, button')) return
        onSelect(job)
      }}
      onPointerEnter={() => onHighlight(company.id)}
      onPointerLeave={(event) => {
        if (!event.currentTarget.contains(document.activeElement)) onHighlight(undefined)
      }}
      onFocusCapture={() => onHighlight(company.id)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onHighlight(undefined)
      }}
    >
      <div className="flex min-w-0 items-start justify-between gap-3">
        <h3 className="min-w-0 flex-1 text-sm font-semibold leading-5">
          <button
            type="button"
            data-job-trigger-id={job.id}
            className="rounded-sm text-left hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onSelect(job)}
          >
            {job.title}
          </button>
        </h3>
        <time
          dateTime={job.publishedAt ?? job.capturedAt}
          className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-muted-foreground"
        >
          <Clock3Icon aria-hidden="true" className="size-3.5" />
          {postingAge(job.publishedAt, job.capturedAt)}
        </time>
      </div>

      <dl className="mt-2 grid min-w-0 gap-1 text-xs text-muted-foreground">
        <div className="flex min-w-0 items-center gap-1.5">
          <dt className="flex shrink-0 items-center gap-1.5 font-medium text-foreground/80">
            <MapPinIcon aria-hidden="true" className="size-3.5 shrink-0" />
            Source location
          </dt>
          <dd className="truncate">{job.locationLabel}</dd>
        </div>
        <div className="flex min-w-0 items-center gap-1.5">
          <dt className="flex shrink-0 items-center gap-1.5 font-medium text-foreground/80">
            <Building2Icon aria-hidden="true" className="size-3.5 shrink-0" />
            Office anchor
          </dt>
          <dd className="truncate">{company.office.label}</dd>
        </div>
      </dl>

      <div className="mt-3 flex min-w-0 items-center justify-between gap-2">
        <Button asChild size="xs" variant="ghost">
          <a href={job.sourceUrl} target="_blank" rel="noreferrer">
            Job posting
            <ArrowUpRightIcon data-icon="inline-end" aria-hidden="true" />
          </a>
        </Button>
        <Button
          data-job-trigger-id={job.id}
          size="xs"
          variant="ghost"
          onClick={() => onSelect(job)}
        >
          View details
          <ChevronRightIcon data-icon="inline-end" aria-hidden="true" />
        </Button>
      </div>
    </article>
  )
}
