import { useCallback, useMemo, useState } from 'react'
import { JobDataBoundary, JobDataNotice, type ReadyJobDataState } from '@/components/jobs/job-data-boundary'
import { JobDetailSheet } from '@/components/jobs/job-detail-sheet'
import { AppHeader } from '@/components/layout/app-header'
import { DesktopWorkspace } from '@/components/layout/desktop-workspace'
import { MobileWorkspace } from '@/components/layout/mobile-workspace'
import { useOfficeViewActions } from '@/components/map/office-view-context'
import { SearchBar } from '@/components/search/search-bar'
import type { JobDataSource } from '@/data/job-boards/data-source'
import { isAnchoredCompany, type Company, type CompanyOffice, type Job } from '@/data/types'
import { useJobData } from '@/hooks/use-job-data'
import { useJobSearch } from '@/hooks/use-job-search'
import { useMediaQuery } from '@/hooks/use-media-query'

export type AppProps = {
  jobDataSource: JobDataSource
}

type ResolvedOfficeEntry = {
  placeId: string
  office: CompanyOffice
}

function sameOffice(left: CompanyOffice, right: CompanyOffice): boolean {
  return (
    left.kind === right.kind &&
    left.confidence === right.confidence &&
    left.label === right.label &&
    left.address === right.address &&
    left.borough === right.borough &&
    left.latitude === right.latitude &&
    left.longitude === right.longitude &&
    left.evidenceDate === right.evidenceDate
  )
}

function companyWithResolvedOffice(
  company: Company,
  resolvedOffices: ReadonlyMap<string, ResolvedOfficeEntry>,
): Company {
  if (!isAnchoredCompany(company)) return company
  if (company.location.office.kind === 'exact') return company
  const placeId = company.officePlaceId?.trim()
  const resolved = resolvedOffices.get(company.id)
  if (!placeId || resolved?.placeId !== placeId) return company
  return {
    ...company,
    location: { state: 'anchored', office: resolved.office },
  }
}

function ReadyApp({ jobDataState }: { jobDataState: ReadyJobDataState }) {
  const search = useJobSearch(jobDataState.dataset, jobDataState.progress.complete)
  const {
    clearCompany,
    selectCompany: selectSearchCompany,
    selectJob: selectSearchJob,
    setQuery,
  } = search
  const { focusOffice, showMap } = useOfficeViewActions()
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const [resolvedOffices, setResolvedOffices] = useState<
    ReadonlyMap<string, ResolvedOfficeEntry>
  >(() => new Map())

  const resolveOffice = useCallback(
    (companyId: string, office: CompanyOffice, placeId: string) => {
      const normalizedPlaceId = placeId.trim()
      if (!normalizedPlaceId || office.kind !== 'exact') return
      setResolvedOffices((current) => {
        const existing = current.get(companyId)
        if (
          existing?.placeId === normalizedPlaceId &&
          sameOffice(existing.office, office)
        ) {
          return current
        }
        const next = new Map(current)
        next.set(companyId, { placeId: normalizedPlaceId, office })
        return next
      })
    },
    [],
  )
  const groups = useMemo(
    () =>
      search.groups.map((group) => ({
        ...group,
        company: companyWithResolvedOffice(group.company, resolvedOffices),
      })),
    [resolvedOffices, search.groups],
  )
  const selectedJobCompany = useMemo(
    () =>
      search.selectedJobCompany
        ? companyWithResolvedOffice(search.selectedJobCompany, resolvedOffices)
        : undefined,
    [resolvedOffices, search.selectedJobCompany],
  )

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
    groups,
    selectedCompanyId: search.focusedCompanyId,
    companyFocusRevision: search.companyFocusRevision,
    highlightedCompanyId: search.highlightedCompanyId,
    selectedJob: search.selectedJob,
    selectedJobCompany,
    selectedCompanyJobs: search.selectedCompanyJobs,
    onSelectCompany: selectCompanyWithCamera,
    onSelectUnanchoredCompany: selectCompanyWithoutCamera,
    onClearCompany: search.clearCompany,
    onClearSelectedJob: search.clearSelectedJob,
    onReset: resetSearch,
    onSelectJob: selectJob,
    onSelectRelatedJob: search.selectRelatedJob,
    onHighlightCompany: search.setHighlightedCompanyId,
    onResolveOffice: resolveOffice,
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
          company={selectedJobCompany}
          relatedJobs={search.selectedCompanyJobs}
          onSelectRelatedJob={search.selectRelatedJob}
          onClose={search.clearSelectedJob}
        />
      ) : null}
    </div>
  )
}

export default function App({ jobDataSource }: AppProps) {
  const { state, retry } = useJobData(jobDataSource)

  return (
    <JobDataBoundary state={state} retry={retry}>
      {state.status === 'ready' ? <ReadyApp jobDataState={state} /> : null}
    </JobDataBoundary>
  )
}
