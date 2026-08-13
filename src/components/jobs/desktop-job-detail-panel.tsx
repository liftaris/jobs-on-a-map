import ArrowLeftIcon from 'lucide-react/dist/esm/icons/arrow-left.mjs'
import ArrowUpRightIcon from 'lucide-react/dist/esm/icons/arrow-up-right.mjs'
import Building2Icon from 'lucide-react/dist/esm/icons/building-2.mjs'
import CalendarDaysIcon from 'lucide-react/dist/esm/icons/calendar-days.mjs'
import MapPinIcon from 'lucide-react/dist/esm/icons/map-pin.mjs'
import { useEffect, useRef } from 'react'
import { useOfficeViewActions } from '@/components/map/office-view-context'
import { LazyOfficeMediaGallery } from '@/components/place-photos/lazy-office-media-gallery'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import type { Company, Job } from '@/data/types'
import { isAnchoredCompany } from '@/data/types'
import {
  companyAnchorLabel,
  companyAnchorText,
  hasExactCompanyAnchor,
} from '@/data/company-anchor'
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
  const detailRef = useRef<HTMLElement>(null)
  const { zoomToOffice } = useOfficeViewActions()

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
        className="@container/job-detail flex min-w-0 flex-col gap-5 p-5 pb-10 outline-none"
      >
        <Button className="w-fit" size="sm" variant="ghost" onClick={onBack}>
          <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
          Back to results
        </Button>

        <header
          data-detail-company-identity
          className="flex min-w-0 flex-col items-stretch gap-3 @md/job-detail:flex-row @md/job-detail:items-center"
        >
          <div className="flex min-w-0 items-center gap-3 @md/job-detail:flex-1">
            <Avatar className="size-12 shrink-0 rounded-xl bg-background ring-1 ring-border">
              {company.logoPath ? (
                <AvatarImage className="object-contain p-1.5" src={company.logoPath} alt="" />
              ) : null}
              <AvatarFallback className="rounded-xl font-mono text-xs">
                {initials(company.name)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-semibold text-foreground">{company.name}</p>
              {company.domain ? (
                <p className="truncate text-xs text-muted-foreground">{company.domain}</p>
              ) : null}
            </div>
          </div>
          {isAnchoredCompany(company) ? (
            <Button
              className="w-full @md/job-detail:ml-auto @md/job-detail:w-auto"
              size="sm"
              variant="outline"
              onClick={() => zoomToOffice(company.id)}
            >
              <MapPinIcon data-icon="inline-start" aria-hidden="true" />
              Zoom to Location
            </Button>
          ) : null}
        </header>

        {hasExactCompanyAnchor(company) ? <LazyOfficeMediaGallery company={company} /> : null}

        <header>
          <h2
            id="desktop-job-detail-title"
            className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground"
          >
            {job.title}
          </h2>
        </header>

        <dl className="grid gap-4 border-y border-border/70 py-4 text-sm text-foreground">
          <div className="grid grid-cols-[24px_1fr] gap-2">
            <dt className="contents">
              <Building2Icon aria-hidden="true" className="text-muted-foreground" />
              <span className="font-mono text-[9px] tracking-[0.1em] uppercase text-muted-foreground">
                {companyAnchorLabel(company)}
              </span>
            </dt>
            <dd className="col-start-2">{companyAnchorText(company)}</dd>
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

        <Button asChild size="lg">
          <a href={job.sourceUrl} target="_blank" rel="noreferrer">
            Open original posting
            <ArrowUpRightIcon data-icon="inline-end" aria-hidden="true" />
          </a>
        </Button>

        <div className="border-t border-border/70 pt-5">
          <RelatedJobList
            jobs={relatedJobs}
            onSelectJob={onSelectRelatedJob}
          />
        </div>
      </article>
    </ScrollArea>
  )
}
