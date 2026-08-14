import { Activity, memo } from 'react'
import type { Company, CompanyOffice, CompanyWithJobs, Job } from '@/data/types'
import { DesktopJobDetailPanel } from '@/components/jobs/desktop-job-detail-panel'
import { JobList } from '@/components/jobs/job-list'
import { JobMapFeatureBoundary } from '@/components/map/lazy-job-map-feature'
import { cn } from '@/lib/utils'

export type DesktopWorkspaceProps = {
  groups: CompanyWithJobs[]
  selectedCompanyId?: string
  companyFocusRevision: number
  highlightedCompanyId?: string
  selectedJob?: Job
  selectedJobCompany?: Company
  selectedCompanyJobs: Job[]
  onSelectCompany: (companyId: string) => void
  onSelectUnanchoredCompany: (companyId: string) => void
  onClearCompany: () => void
  onClearSelectedJob: () => void
  onReset: () => void
  onSelectJob: (job: Job) => void
  onSelectRelatedJob: (job: Job) => void
  onHighlightCompany: (companyId?: string) => void
  onResolveOffice: (companyId: string, office: CompanyOffice, placeId: string) => void
}

export const DesktopWorkspace = memo(function DesktopWorkspace(props: DesktopWorkspaceProps) {
  const detailOpen = Boolean(props.selectedJob && props.selectedJobCompany)

  return (
    <div
      className={cn(
        'grid h-full min-h-0 transition-[grid-template-columns] duration-200 motion-reduce:transition-none',
        detailOpen
          ? 'grid-cols-[minmax(460px,48%)_minmax(0,1fr)]'
          : 'grid-cols-[minmax(380px,40%)_minmax(0,1fr)]',
      )}
    >
      <aside
        className="relative z-10 min-h-0 overflow-hidden border-r border-border bg-background/80 shadow-[8px_0_24px_-18px] shadow-foreground/20 backdrop-blur-xl"
        aria-label={props.selectedJob ? 'Job details' : 'Job results'}
      >
        <Activity mode={detailOpen ? 'hidden' : 'visible'}>
          <JobList
            groups={props.groups}
            active={!detailOpen}
            selectedCompanyId={props.selectedCompanyId}
            companyFocusRevision={props.companyFocusRevision}
            onReset={props.onReset}
            onSelectJob={props.onSelectJob}
            onHighlightCompany={props.onHighlightCompany}
          />
        </Activity>
        {props.selectedJob && props.selectedJobCompany ? (
          <DesktopJobDetailPanel
            job={props.selectedJob}
            company={props.selectedJobCompany}
            relatedJobs={props.selectedCompanyJobs}
            onBack={props.onClearSelectedJob}
            onSelectRelatedJob={props.onSelectRelatedJob}
          />
        ) : null}
      </aside>
      <section className="map-vignette relative min-h-0 overflow-hidden bg-muted" aria-label="Company office map">
        <JobMapFeatureBoundary
          groups={props.groups}
          selectedCompanyId={props.selectedCompanyId}
          detailCompanyId={props.selectedJobCompany?.id}
          showViewModeControl={detailOpen}
          highlightedCompanyId={props.highlightedCompanyId}
          onSelectCompany={props.onSelectCompany}
          onSelectUnanchoredCompany={props.onSelectUnanchoredCompany}
          onClearCompany={props.onClearCompany}
          onHighlightCompany={props.onHighlightCompany}
          onResolveOffice={props.onResolveOffice}
          className="h-full"
        />
      </section>
    </div>
  )
})
