import { ArrowUpRightIcon, Building2Icon, CalendarDaysIcon, DatabaseIcon, MapPinIcon } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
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

export type JobDetailSheetProps = {
  job?: Job
  company?: Company
  relatedJobs: Job[]
  onSelectRelatedJob: (job: Job) => void
  onClose: () => void
}

export function JobDetailSheet({
  job,
  company,
  relatedJobs,
  onSelectRelatedJob,
  onClose,
}: JobDetailSheetProps) {
  return (
    <Sheet open={Boolean(job && company)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="bottom"
        className="max-h-[88svh] rounded-t-2xl"
      >
        {job && company ? (
          <>
            <SheetHeader className="gap-3 border-b border-ink/10 pb-5">
              <div className="flex items-center gap-3">
                <Avatar className="size-11 rounded-xl bg-white ring-1 ring-ink/10">
                  <AvatarImage className="object-contain p-1.5" src={company.logoPath} alt="" />
                  <AvatarFallback className="rounded-xl font-mono text-xs">
                    {initials(company.name)}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="truncate font-mono text-[10px] tracking-[0.1em] uppercase text-paper-subtle">
                    {company.name}
                  </p>
                  <SheetTitle className="text-xl leading-tight">{job.title}</SheetTitle>
                </div>
              </div>
              <SheetDescription className="text-paper-subtle">
                Snapshot metadata from the company's canonical public job board.
              </SheetDescription>
            </SheetHeader>
            <div
              data-mobile-detail-scroll
              className="flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4"
            >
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
              <dl className="grid gap-4 text-sm">
                <div className="grid grid-cols-[24px_1fr] gap-2">
                  <dt className="contents">
                    <MapPinIcon aria-hidden="true" className="text-paper-subtle" />
                    <span className="font-mono text-[9px] tracking-[0.1em] uppercase text-paper-subtle">Posting location</span>
                  </dt>
                  <dd className="col-start-2">{job.locationLabel}</dd>
                </div>
                <div className="grid grid-cols-[24px_1fr] gap-2">
                  <dt className="contents">
                    <Building2Icon aria-hidden="true" className="text-paper-subtle" />
                    <span className="font-mono text-[9px] tracking-[0.1em] uppercase text-paper-subtle">Map anchor</span>
                  </dt>
                  <dd className="col-start-2">{company.office.address}</dd>
                </div>
                <div className="grid grid-cols-[24px_1fr] gap-2">
                  <dt className="contents">
                    <CalendarDaysIcon aria-hidden="true" className="text-paper-subtle" />
                    <span className="font-mono text-[9px] tracking-[0.1em] uppercase text-paper-subtle">Published</span>
                  </dt>
                  <dd className="col-start-2">{formatDate(job.publishedAt)}</dd>
                </div>
              </dl>
              <Separator className="bg-ink/10" />
              <p className="text-sm leading-6 text-paper-subtle">
                This PoC does not infer salary, office attendance, or team data when the source feed does not provide it. The original posting is the authority for current availability and full details.
              </p>
              <Separator className="bg-ink/10" />
              <RelatedJobList
                company={company}
                jobs={relatedJobs}
                onSelectJob={onSelectRelatedJob}
              />
            </div>
            <SheetFooter className="border-t border-ink/10 bg-paper-muted/60">
              <Button asChild size="lg">
                <a href={job.sourceUrl} target="_blank" rel="noreferrer">
                  Open original posting
                  <ArrowUpRightIcon data-icon="inline-end" aria-hidden="true" />
                </a>
              </Button>
              <p className="text-center font-mono text-[9px] tracking-[0.08em] uppercase text-paper-subtle">
                Captured {job.capturedAt}
              </p>
            </SheetFooter>
          </>
        ) : (
          <SheetTitle className="sr-only">Job details</SheetTitle>
        )}
      </SheetContent>
    </Sheet>
  )
}
