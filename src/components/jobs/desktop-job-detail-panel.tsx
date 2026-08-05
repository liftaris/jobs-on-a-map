import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  Building2Icon,
  CalendarDaysIcon,
  DatabaseIcon,
  MapPinIcon,
} from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useOfficeView } from '@/components/map/office-view-context'
import { PhotorealisticBuildingPreview } from '@/components/three-d'
import type { Company, Job } from '@/data/types'
import { RelatedJobList } from './related-job-list'

function initials(value: string): string {
  return value.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()
}

function formatDate(value?: string): string {
  if (!value) return 'Publication date unavailable'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Publication date unavailable'
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(date)
}

function sourceLabel(source: Job['source']): string {
  if (source === 'greenhouse') return 'Greenhouse'
  if (source === 'ashby') return 'Ashby'
  if (source === 'lever') return 'Lever'
  return 'Company site'
}

export type DesktopJobDetailPanelProps = {
  job: Job
  company: Company
  relatedJobs: Job[]
  onBack: () => void
  onSelectRelatedJob: (job: Job) => void
}

export function DesktopJobDetailPanel({
  job,
  company,
  relatedJobs,
  onBack,
  onSelectRelatedJob,
}: DesktopJobDetailPanelProps) {
  const { openStreetView } = useOfficeView()
  const detailRef = useRef<HTMLElement>(null)

  useEffect(() => {
    detailRef.current?.focus()
  }, [job.id])

  return (
    <ScrollArea className="h-full min-w-0 bg-transparent text-foreground">
      <article
        ref={detailRef}
        data-job-detail-focus
        tabIndex={-1}
        aria-labelledby="desktop-job-detail-title"
        className="flex min-w-0 flex-col gap-5 p-5 pb-10 outline-none"
      >
        <Button className="w-fit" size="sm" variant="ghost" onClick={onBack}>
          <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
          Back to results
        </Button>

        <header data-detail-company-identity className="flex min-w-0 items-center gap-3">
          <Avatar className="size-12 shrink-0 rounded-xl bg-background ring-1 ring-border">
            <AvatarImage className="object-contain p-1.5" src={company.logoPath} alt="" />
            <AvatarFallback className="rounded-xl font-mono text-xs">
              {initials(company.name)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-foreground">{company.name}</p>
            <p className="truncate text-xs text-muted-foreground">{company.domain}</p>
          </div>
        </header>

        <PhotorealisticBuildingPreview
          company={company}
          variant="expanded"
          onActivate={() => openStreetView(company.id)}
        />

        <header className="flex flex-col gap-3">
          <h2
            id="desktop-job-detail-title"
            className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground"
          >
            {job.title}
          </h2>
          <div className="flex flex-wrap gap-2">
            <Badge variant="secondary">
              <Building2Icon data-icon="inline-start" aria-hidden="true" />
              {company.name}
            </Badge>
            <Badge variant="outline" className="border-border text-foreground">
              <DatabaseIcon data-icon="inline-start" aria-hidden="true" />
              {sourceLabel(job.source)}
            </Badge>
          </div>
        </header>

        <dl className="grid gap-4 border-y border-border/70 py-4 text-sm text-foreground">
          <div className="grid grid-cols-[24px_1fr] gap-2">
            <dt className="contents">
              <MapPinIcon aria-hidden="true" className="text-muted-foreground" />
              <span className="font-mono text-[9px] tracking-[0.1em] uppercase text-muted-foreground">
                Posting location
              </span>
            </dt>
            <dd className="col-start-2">{job.locationLabel}</dd>
          </div>
          <div className="grid grid-cols-[24px_1fr] gap-2">
            <dt className="contents">
              <Building2Icon aria-hidden="true" className="text-muted-foreground" />
              <span className="font-mono text-[9px] tracking-[0.1em] uppercase text-muted-foreground">
                Office anchor
              </span>
            </dt>
            <dd className="col-start-2">{company.office.address}</dd>
          </div>
          <div className="grid grid-cols-[24px_1fr] gap-2">
            <dt className="contents">
              <CalendarDaysIcon aria-hidden="true" className="text-muted-foreground" />
              <span className="font-mono text-[9px] tracking-[0.1em] uppercase text-muted-foreground">
                Published
              </span>
            </dt>
            <dd className="col-start-2">{formatDate(job.publishedAt)}</dd>
          </div>
        </dl>

        <p className="border-l-2 border-border pl-4 text-sm leading-6 text-muted-foreground">
          Salary, office attendance, team, and experience requirements are omitted when the source feed does not provide them. The original posting is the authority for full details and current availability.
        </p>

        <Button asChild size="lg">
          <a href={job.sourceUrl} target="_blank" rel="noreferrer">
            Open original posting
            <ArrowUpRightIcon data-icon="inline-end" aria-hidden="true" />
          </a>
        </Button>

        <div className="border-t border-border/70 pt-5">
          <RelatedJobList
            company={company}
            jobs={relatedJobs}
            onSelectJob={onSelectRelatedJob}
          />
        </div>

        <p className="text-center font-mono text-[9px] tracking-[0.08em] uppercase text-muted-foreground">
          Captured {job.capturedAt}
        </p>
      </article>
    </ScrollArea>
  )
}
