import type { Company, CompanyWithJobs, Job } from '@/data/types'
import { DesktopJobDetailPanel } from '@/components/jobs/desktop-job-detail-panel'
import { JobList } from '@/components/jobs/job-list'
import { JobMap } from '@/components/map/job-map'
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
  onClearCompany: () => void
  onClearSelectedJob: () => void
  onReset: () => void
  onSelectJob: (job: Job) => void
  onSelectRelatedJob: (job: Job) => void
  onHighlightCompany: (companyId?: string) => void
}

export function DesktopWorkspace(props: DesktopWorkspaceProps) {
  return (
    <div
      className={cn(
        'grid h-full min-h-0 transition-[grid-template-columns] duration-200 motion-reduce:transition-none',
        props.selectedJob && props.selectedJobCompany
          ? 'grid-cols-[minmax(460px,48%)_minmax(0,1fr)]'
          : 'grid-cols-[minmax(380px,40%)_minmax(0,1fr)]',
      )}
    >
      <aside
        className="relative z-10 min-h-0 overflow-hidden border-r border-border bg-background/80 shadow-[8px_0_24px_-18px] shadow-foreground/20 backdrop-blur-xl"
        aria-label={props.selectedJob ? 'Job details' : 'Job results'}
      >
        {props.selectedJob && props.selectedJobCompany ? (
          <DesktopJobDetailPanel
            job={props.selectedJob}
            company={props.selectedJobCompany}
            relatedJobs={props.selectedCompanyJobs}
            onBack={props.onClearSelectedJob}
            onSelectRelatedJob={props.onSelectRelatedJob}
          />
        ) : (
          <JobList
            groups={props.groups}
            selectedCompanyId={props.selectedCompanyId}
            companyFocusRevision={props.companyFocusRevision}
            onReset={props.onReset}
            onSelectJob={props.onSelectJob}
            onHighlightCompany={props.onHighlightCompany}
          />
        )}
      </aside>
      <section className="map-vignette relative min-h-0 overflow-hidden bg-muted" aria-label="Company office map">
        <JobMap
          groups={props.groups}
          selectedCompanyId={props.selectedCompanyId}
          detailCompanyId={props.selectedJobCompany?.id}
          showViewModeControl={Boolean(props.selectedJob && props.selectedJobCompany)}
          highlightedCompanyId={props.highlightedCompanyId}
          onSelectCompany={props.onSelectCompany}
          onClearCompany={props.onClearCompany}
          onHighlightCompany={props.onHighlightCompany}
          className="h-full"
        />
      </section>
    </div>
  )
}
