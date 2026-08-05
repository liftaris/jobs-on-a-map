import { useEffect, useRef } from 'react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import type { CompanyWithJobs, Job } from '@/data/types'
import { CompanyFocusBanner } from './company-focus-banner'
import { EmptyResults } from './empty-results'
import { JobCard } from './job-card'

function initials(value: string): string {
  return value.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()
}

export type JobListProps = {
  groups: CompanyWithJobs[]
  selectedCompanyId?: string
  onClearCompany: () => void
  onReset: () => void
  onSelectJob: (job: Job) => void
  onHighlightCompany: (companyId?: string) => void
  showFocusedCompanyPreview?: boolean
}

export function JobList({
  groups,
  selectedCompanyId,
  onClearCompany,
  onReset,
  onSelectJob,
  onHighlightCompany,
  showFocusedCompanyPreview = false,
}: JobListProps) {
  const topRef = useRef<HTMLDivElement>(null)
  const selectedGroup = groups.find((group) => group.company.id === selectedCompanyId)

  useEffect(() => {
    if (!selectedCompanyId) return
    topRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [selectedCompanyId])

  return (
    <ScrollArea className="h-full min-w-0">
      <div ref={topRef} className="flex min-w-0 flex-col gap-4 p-4 pb-24 lg:p-5 lg:pb-8">
        {selectedGroup ? (
          <CompanyFocusBanner
            company={selectedGroup.company}
            jobCount={selectedGroup.jobs.length}
            onClear={onClearCompany}
            show3DPreview={showFocusedCompanyPreview}
          />
        ) : null}
        {groups.length === 0 ? <EmptyResults onReset={onReset} /> : null}
        {groups.map(({ company, jobs }) => (
          <section
            key={company.id}
            aria-label={company.id === selectedCompanyId ? `${company.name} jobs` : undefined}
            aria-labelledby={company.id === selectedCompanyId ? undefined : `company-${company.id}`}
            className="flex min-w-0 scroll-mt-4 flex-col gap-3"
          >
            {company.id !== selectedCompanyId ? (
              <header className="flex items-center gap-3 px-1 pt-1">
              <Avatar className="size-9 rounded-lg bg-white ring-1 ring-border">
                <AvatarImage className="object-contain p-1" src={company.logoPath} alt="" />
                <AvatarFallback className="rounded-lg font-mono text-[10px]">
                  {initials(company.name)}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <h2 id={`company-${company.id}`} className="truncate text-sm font-semibold text-foreground">
                  {company.name}
                </h2>
                <p className="truncate font-mono text-[9px] tracking-[0.08em] uppercase text-muted-foreground">
                  {company.office.address}
                </p>
              </div>
              <Badge variant="secondary" className="font-mono">
                {jobs.length}
              </Badge>
              </header>
            ) : null}
            <div className="grid min-w-0 gap-3">
              {jobs.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  company={company}
                  onSelect={onSelectJob}
                  onHighlight={onHighlightCompany}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </ScrollArea>
  )
}
