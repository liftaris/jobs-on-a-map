import type { CompanyWithJobs, Job } from '@/data/types'
import { JobList } from '@/components/jobs/job-list'
import { JobMap } from '@/components/map/job-map'

export type DesktopWorkspaceProps = {
  groups: CompanyWithJobs[]
  selectedCompanyId?: string
  highlightedCompanyId?: string
  onSelectCompany: (companyId: string) => void
  onClearCompany: () => void
  onReset: () => void
  onSelectJob: (job: Job) => void
  onHighlightCompany: (companyId?: string) => void
}

export function DesktopWorkspace(props: DesktopWorkspaceProps) {
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(390px,42%)_minmax(0,1fr)]">
      <aside className="min-h-0 overflow-hidden border-r border-border bg-sidebar" aria-label="Job results">
        <JobList
          groups={props.groups}
          selectedCompanyId={props.selectedCompanyId}
          onClearCompany={props.onClearCompany}
          onReset={props.onReset}
          onSelectJob={props.onSelectJob}
          onHighlightCompany={props.onHighlightCompany}
        />
      </aside>
      <section className="map-vignette relative min-h-0 overflow-hidden bg-muted" aria-label="Company office map">
        <JobMap
          groups={props.groups}
          selectedCompanyId={props.selectedCompanyId}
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
