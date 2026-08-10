import ArrowUpRightIcon from 'lucide-react/dist/esm/icons/arrow-up-right.mjs'
import Building2Icon from 'lucide-react/dist/esm/icons/building-2.mjs'
import ChevronRightIcon from 'lucide-react/dist/esm/icons/chevron-right.mjs'
import Clock3Icon from 'lucide-react/dist/esm/icons/clock-3.mjs'
import { Button } from '@/components/ui/button'
import { companyAnchorLabel, companyAnchorText } from '@/data/company-anchor'
import type { Company, Job } from '@/data/types'

type PostingAge = {
  label: string
  dateTime?: string
}

function postingAge(publishedAt: string | undefined, capturedAt: string): PostingAge {
  if (!publishedAt) return { label: 'Date unavailable' }
  const published = new Date(publishedAt)
  const captured = new Date(`${capturedAt}T23:59:59Z`)
  if (Number.isNaN(published.getTime()) || Number.isNaN(captured.getTime())) {
    return { label: 'Date unavailable' }
  }

  const days = Math.max(0, Math.floor((captured.getTime() - published.getTime()) / 86_400_000))
  if (days === 0) return { label: 'Today', dateTime: publishedAt }
  if (days < 7) return { label: `${days}d`, dateTime: publishedAt }
  if (days < 35) return { label: `${Math.floor(days / 7)}w`, dateTime: publishedAt }
  return { label: `${Math.floor(days / 30)}mo`, dateTime: publishedAt }
}

export type JobCardProps = {
  job: Job
  company: Company
  onSelect: (job: Job) => void
  onHighlight: (companyId?: string) => void
}

export function JobCard({ job, company, onSelect, onHighlight }: JobCardProps) {
  const age = postingAge(job.publishedAt, job.capturedAt)

  return (
    <article
      data-job-row={job.id}
      data-job-list-navigation-item
      className="@container/job-card relative min-w-0 cursor-pointer px-3 py-3 text-foreground [contain-intrinsic-size:auto_164px] [content-visibility:auto] transition-colors duration-150 hover:bg-muted/55 focus-within:bg-muted/45 focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring motion-reduce:transition-none"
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
      <div
        data-job-row-heading
        className="flex min-w-0 flex-col items-start gap-1 @sm/job-card:flex-row @sm/job-card:justify-between @sm/job-card:gap-3"
      >
        <h3 className="min-w-0 flex-1 text-sm font-semibold leading-5">
          <button
            type="button"
            data-job-trigger-id={job.id}
            data-job-list-navigation-target
            className="rounded-sm text-left hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => onSelect(job)}
          >
            {job.title}
          </button>
        </h3>
        {age.dateTime ? (
          <time
            dateTime={age.dateTime}
            className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-muted-foreground"
          >
            <Clock3Icon aria-hidden="true" className="size-3.5" />
            {age.label}
          </time>
        ) : (
          <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-muted-foreground">
            <Clock3Icon aria-hidden="true" className="size-3.5" />
            {age.label}
          </span>
        )}
      </div>

      <dl className="mt-2 grid min-w-0 gap-1 text-xs text-muted-foreground">
        <div className="flex min-w-0 items-center gap-1.5">
          <dt className="flex shrink-0 items-center gap-1.5 font-medium text-foreground/80">
            <Building2Icon aria-hidden="true" className="size-3.5 shrink-0" />
            {companyAnchorLabel(company)}
          </dt>
          <dd className="truncate">{companyAnchorText(company)}</dd>
        </div>
      </dl>

      <div
        data-job-row-actions
        className="mt-3 flex min-w-0 flex-col items-stretch gap-2 @sm/job-card:flex-row @sm/job-card:items-center @sm/job-card:justify-between"
      >
        <Button
          asChild
          className="w-full justify-between @sm/job-card:w-auto"
          size="xs"
          variant="ghost"
        >
          <a href={job.sourceUrl} target="_blank" rel="noreferrer">
            Job posting
            <ArrowUpRightIcon data-icon="inline-end" aria-hidden="true" />
          </a>
        </Button>
        <Button
          data-job-trigger-id={job.id}
          className="w-full justify-between @sm/job-card:w-auto"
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
