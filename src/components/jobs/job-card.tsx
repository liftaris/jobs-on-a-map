import {
  ArrowUpRightIcon,
  Building2Icon,
  ChevronRightIcon,
  Clock3Icon,
  MapPinIcon,
} from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import type { Company, Job } from '@/data/types'

function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()
}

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

function workplaceLabel(value: Job['workplaceType']): string | undefined {
  if (value === 'unknown') return undefined
  if (value === 'onsite') return 'On-site'
  return value.charAt(0).toUpperCase() + value.slice(1)
}

export type JobCardProps = {
  job: Job
  company: Company
  onSelect: (job: Job) => void
  onHighlight: (companyId?: string) => void
}

export function JobCard({ job, company, onSelect, onHighlight }: JobCardProps) {
  const workplace = workplaceLabel(job.workplaceType)

  return (
    <Card
      size="sm"
      className="relative min-w-0 cursor-pointer bg-card text-card-foreground ring-1 ring-ink/10 [contain-intrinsic-size:auto_280px] [content-visibility:auto] transition-[transform,box-shadow] duration-150 hover:-translate-y-0.5 hover:shadow-[0_16px_34px_-20px_oklch(0.05_0.03_205)] focus-within:ring-2 focus-within:ring-primary"
      onClick={(event) => {
        if ((event.target as HTMLElement).closest('a, button')) return
        onSelect(job)
      }}
      onMouseEnter={() => onHighlight(company.id)}
      onMouseLeave={(event) => {
        if (!event.currentTarget.contains(document.activeElement)) onHighlight(undefined)
      }}
      onFocusCapture={() => onHighlight(company.id)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onHighlight(undefined)
      }}
    >
      <CardHeader className="gap-3">
        <div className="flex items-start justify-between gap-3">
          <CardTitle className="min-w-0 flex-1 text-base leading-5">
            <button
              type="button"
              data-job-trigger-id={job.id}
              className="rounded-sm text-left hover:underline hover:underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              onClick={() => onSelect(job)}
            >
              {job.title}
            </button>
          </CardTitle>
          <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-paper-subtle">
            <Clock3Icon aria-hidden="true" className="size-3.5" />
            {postingAge(job.publishedAt, job.capturedAt)}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="outline" className="max-w-full border-ink/10 bg-paper-muted/70 text-ink">
            <MapPinIcon data-icon="inline-start" aria-hidden="true" />
            <span className="truncate">{job.locationLabel}</span>
          </Badge>
          <Badge variant="outline" className="border-ink/10 text-ink/75">
            <Building2Icon data-icon="inline-start" aria-hidden="true" />
            NYC office anchor
          </Badge>
          {workplace ? (
            <Badge variant="outline" className="border-ink/10 text-ink/75">
              {workplace}
            </Badge>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center gap-3 rounded-lg bg-paper-muted/55 p-2.5 ring-1 ring-ink/8">
          <Avatar className="size-10 rounded-lg bg-white ring-1 ring-ink/10">
            <AvatarImage className="object-contain p-1.5" src={company.logoPath} alt="" />
            <AvatarFallback className="rounded-lg font-mono text-[10px]">
              {initials(company.name)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-ink">{company.name}</p>
            <p className="truncate font-mono text-[9px] tracking-[0.06em] text-paper-subtle">
              {company.domain}
            </p>
            <p className="mt-0.5 line-clamp-1 text-[11px] text-paper-subtle">
              {company.office.address}
            </p>
          </div>
        </div>
      </CardContent>
      <CardFooter className="justify-between border-ink/8 bg-paper-muted/45">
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
      </CardFooter>
    </Card>
  )
}
