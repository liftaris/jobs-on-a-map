import { useCallback } from 'react'
import { JobDataBoundary, JobDataNotice, type ReadyJobDataState } from '@/components/jobs/job-data-boundary'
import { JobDetailSheet } from '@/components/jobs/job-detail-sheet'
import { AppHeader } from '@/components/layout/app-header'
import { DesktopWorkspace } from '@/components/layout/desktop-workspace'
import { MobileWorkspace } from '@/components/layout/mobile-workspace'
import {
  JobMapFeatureBoundary,
  type JobMapFeatureIntegration,
} from '@/components/map/lazy-job-map-feature'
import { prepareJobMapFeature } from '@/components/map/job-map-feature-loader'
import { useOfficeViewActions } from '@/components/map/office-view-context'
import { SearchBar } from '@/components/search/search-bar'
import type { JobDataSource } from '@/data/job-boards/data-source'
import type { Job } from '@/data/types'
import { useJobData } from '@/hooks/use-job-data'
import { useJobSearch } from '@/hooks/use-job-search'
import { useMediaQuery } from '@/hooks/use-media-query'

export type AppProps = {
  jobDataSource: JobDataSource
  mapFeatureIntegration?: JobMapFeatureIntegration
}

const defaultJobMapFeatureIntegration: JobMapFeatureIntegration = {
  component: JobMapFeatureBoundary,
  prepare: prepareJobMapFeature,
}

function ReadyApp({
  jobDataState,
  mapFeatureIntegration,
}: {
  jobDataState: ReadyJobDataState
  mapFeatureIntegration: JobMapFeatureIntegration
}) {
  const search = useJobSearch(jobDataState.dataset, jobDataState.progress.complete)
  const {
    clearCompany,
    selectCompany: selectSearchCompany,
    selectJob: selectSearchJob,
    setQuery,
  } = search
  const { focusOffice, showMap } = useOfficeViewActions()
  const isDesktop = useMediaQuery('(min-width: 1024px)')

  const resetSearch = useCallback(() => {
    setQuery('')
    clearCompany()
  }, [clearCompany, setQuery])

  const selectCompanyWithCamera = useCallback(
    (companyId: string) => {
      selectSearchCompany(companyId)
      focusOffice(companyId)
    },
    [focusOffice, selectSearchCompany],
  )

  const selectCompanyWithoutCamera = useCallback(
    (companyId: string) => {
      showMap()
      selectSearchCompany(companyId)
    },
    [selectSearchCompany, showMap],
  )

  const selectJob = useCallback(
    (job: Job) => {
      selectSearchJob(job)
      focusOffice(job.companyId)
    },
    [focusOffice, selectSearchJob],
  )

  const workspaceProps = {
    mapFeatureIntegration,
    groups: search.groups,
    selectedCompanyId: search.focusedCompanyId,
    companyFocusRevision: search.companyFocusRevision,
    highlightedCompanyId: search.highlightedCompanyId,
    selectedJob: search.selectedJob,
    selectedJobCompany: search.selectedJobCompany,
    selectedCompanyJobs: search.selectedCompanyJobs,
    onSelectCompany: selectCompanyWithCamera,
    onSelectUnanchoredCompany: selectCompanyWithoutCamera,
    onClearCompany: search.clearCompany,
    onClearSelectedJob: search.clearSelectedJob,
    onReset: resetSearch,
    onSelectJob: selectJob,
    onSelectRelatedJob: search.selectRelatedJob,
    onHighlightCompany: search.setHighlightedCompanyId,
  }

  return (
    <div className="grid h-svh min-h-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-background">
      <AppHeader>
        <SearchBar
          query={search.query}
          onQueryChange={search.setQuery}
          resultCount={search.jobs.length}
          companyCount={search.groups.length}
        />
        <JobDataNotice state={jobDataState} />
        <span className="sr-only" aria-live="polite">
          {jobDataState.progress.complete
            ? `${search.jobs.length} jobs at ${search.groups.length} companies`
            : ''}
        </span>
      </AppHeader>
      <main className="min-h-0 overflow-hidden">
        {isDesktop ? (
          <DesktopWorkspace {...workspaceProps} />
        ) : (
          <MobileWorkspace
            {...workspaceProps}
            view={search.view}
            onViewChange={search.setView}
          />
        )}
      </main>
      {!isDesktop ? (
        <JobDetailSheet
          job={search.selectedJob}
          company={search.selectedJobCompany}
          relatedJobs={search.selectedCompanyJobs}
          onSelectRelatedJob={search.selectRelatedJob}
          onClose={search.clearSelectedJob}
        />
      ) : null}
    </div>
  )
}

export default function App({
  jobDataSource,
  mapFeatureIntegration = defaultJobMapFeatureIntegration,
}: AppProps) {
  const { state, retry } = useJobData(jobDataSource)

  return (
    <JobDataBoundary state={state} retry={retry}>
      {state.status === 'ready' ? (
        <ReadyApp
          jobDataState={state}
          mapFeatureIntegration={mapFeatureIntegration}
        />
      ) : null}
    </JobDataBoundary>
  )
}
