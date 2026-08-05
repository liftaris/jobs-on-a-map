import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  Building2Icon,
  CalendarDaysIcon,
  DatabaseIcon,
  MapPinIcon,
} from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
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

  return (
    <ScrollArea className="h-full min-w-0 bg-card text-card-foreground">
      <article aria-labelledby="desktop-job-detail-title" className="flex min-w-0 flex-col gap-5 p-5 pb-10">
        <Button className="w-fit" size="sm" variant="ghost" onClick={onBack}>
          <ArrowLeftIcon data-icon="inline-start" aria-hidden="true" />
          Back to results
        </Button>

        <header className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <Avatar className="size-12 rounded-xl bg-white ring-1 ring-ink/10">
              <AvatarImage className="object-contain p-1.5" src={company.logoPath} alt="" />
              <AvatarFallback className="rounded-xl font-mono text-xs">
                {initials(company.name)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <p className="truncate font-mono text-[10px] tracking-[0.1em] uppercase text-paper-subtle">
                {company.name}
              </p>
              <p className="truncate text-xs text-paper-subtle">{company.domain}</p>
            </div>
          </div>
          <div>
            <h2 id="desktop-job-detail-title" className="text-2xl font-semibold leading-tight tracking-[-0.025em] text-ink">
              {job.title}
            </h2>
            <p className="mt-2 text-sm leading-6 text-paper-subtle">
              Snapshot metadata from the company's canonical public job board.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant="secondary" className="bg-ink text-card">
              <Building2Icon data-icon="inline-start" aria-hidden="true" />
              {company.name}
            </Badge>
            <Badge variant="outline" className="border-ink/20 text-ink">
              <DatabaseIcon data-icon="inline-start" aria-hidden="true" />
              Greenhouse
            </Badge>
          </div>
        </header>

        <PhotorealisticBuildingPreview
          company={company}
          variant="expanded"
          onActivate={() => openStreetView(company.id)}
        />

        <Separator className="bg-ink/10" />

        <dl className="grid gap-4 text-sm text-ink">
          <div className="grid grid-cols-[24px_1fr] gap-2">
            <dt className="contents">
              <MapPinIcon aria-hidden="true" className="text-paper-subtle" />
              <span className="font-mono text-[9px] tracking-[0.1em] uppercase text-paper-subtle">
                Posting location
              </span>
            </dt>
            <dd className="col-start-2">{job.locationLabel}</dd>
          </div>
          <div className="grid grid-cols-[24px_1fr] gap-2">
            <dt className="contents">
              <Building2Icon aria-hidden="true" className="text-paper-subtle" />
              <span className="font-mono text-[9px] tracking-[0.1em] uppercase text-paper-subtle">
                Office anchor
              </span>
            </dt>
            <dd className="col-start-2">{company.office.address}</dd>
          </div>
          <div className="grid grid-cols-[24px_1fr] gap-2">
            <dt className="contents">
              <CalendarDaysIcon aria-hidden="true" className="text-paper-subtle" />
              <span className="font-mono text-[9px] tracking-[0.1em] uppercase text-paper-subtle">
                Published
              </span>
            </dt>
            <dd className="col-start-2">{formatDate(job.publishedAt)}</dd>
          </div>
        </dl>

        <p className="rounded-xl bg-paper-muted/55 p-3 text-sm leading-6 text-paper-subtle ring-1 ring-ink/8">
          Salary, office attendance, team, and experience requirements are omitted when the source feed does not provide them. The original posting is the authority for full details and current availability.
        </p>

        <Button asChild size="lg">
          <a href={job.sourceUrl} target="_blank" rel="noreferrer">
            Open original posting
            <ArrowUpRightIcon data-icon="inline-end" aria-hidden="true" />
          </a>
        </Button>

        <Separator className="bg-ink/10" />

        <RelatedJobList
          company={company}
          jobs={relatedJobs}
          onSelectJob={onSelectRelatedJob}
        />

        <p className="text-center font-mono text-[9px] tracking-[0.08em] uppercase text-paper-subtle">
          Captured {job.capturedAt}
        </p>
      </article>
    </ScrollArea>
  )
}
