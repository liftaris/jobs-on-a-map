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
  const selectedGroupRef = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!selectedCompanyId) return
    selectedGroupRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' })
  }, [selectedCompanyId])

  return (
    <ScrollArea className="h-full min-w-0 bg-transparent">
      <div className="flex min-w-0 flex-col gap-4 p-4 pb-24 lg:p-5 lg:pb-8">
        {groups.length === 0 ? <EmptyResults onReset={onReset} /> : null}
        {groups.map(({ company, jobs }) => {
          const isSelected = company.id === selectedCompanyId

          return (
            <section
              key={company.id}
              ref={isSelected ? selectedGroupRef : undefined}
              data-company-group={company.id}
              aria-labelledby={`company-${company.id}`}
              className="min-w-0 scroll-mt-4 overflow-hidden rounded-xl border border-border/80 bg-card/65 shadow-sm"
            >
              {isSelected ? (
                <CompanyFocusBanner
                  company={company}
                  jobCount={jobs.length}
                  onClear={onClearCompany}
                  show3DPreview={showFocusedCompanyPreview}
                />
              ) : (
                <header
                  data-company-header={company.id}
                  className="flex min-w-0 items-center gap-3 border-b border-border/70 px-3 py-3"
                >
                  <Avatar className="size-9 shrink-0 rounded-lg bg-background ring-1 ring-border">
                    <AvatarImage className="object-contain p-1" src={company.logoPath} alt="" />
                    <AvatarFallback className="rounded-lg font-mono text-[10px]">
                      {initials(company.name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <h2
                      id={`company-${company.id}`}
                      className="truncate text-sm font-semibold text-foreground"
                    >
                      {company.name}
                    </h2>
                    <p className="truncate text-xs text-muted-foreground">
                      {company.office.address}
                    </p>
                  </div>
                  <Badge variant="secondary" className="shrink-0 font-mono text-[10px]">
                    {jobs.length} {jobs.length === 1 ? 'job' : 'jobs'}
                  </Badge>
                </header>
              )}
              <div className="divide-y divide-border/70">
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
          )
        })}
      </div>
    </ScrollArea>
  )
}
