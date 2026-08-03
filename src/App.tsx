import { DatabaseIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { JobDetailSheet } from '@/components/jobs/job-detail-sheet'
import { AppHeader } from '@/components/layout/app-header'
import { DesktopWorkspace } from '@/components/layout/desktop-workspace'
import { MobileWorkspace } from '@/components/layout/mobile-workspace'
import { SearchBar } from '@/components/search/search-bar'
import { useJobSearch } from '@/hooks/use-job-search'
import { useMediaQuery } from '@/hooks/use-media-query'

export default function App() {
  const search = useJobSearch()
  const isDesktop = useMediaQuery('(min-width: 1024px)')

  const resetSearch = () => {
    search.setQuery('')
    search.clearCompany()
  }

  const workspaceProps = {
    groups: search.groups,
    selectedCompanyId: search.companyId,
    highlightedCompanyId: search.highlightedCompanyId,
    selectedJob: search.selectedJob,
    selectedJobCompany: search.selectedJobCompany,
    selectedCompanyJobs: search.selectedCompanyJobs,
    onSelectCompany: search.selectCompany,
    onClearCompany: search.clearCompany,
    onClearSelectedJob: search.clearSelectedJob,
    onReset: resetSearch,
    onSelectJob: search.selectJob,
    onSelectRelatedJob: search.selectRelatedJob,
    onHighlightCompany: search.setHighlightedCompanyId,
  }

  return (
    <div className="grid h-svh min-h-0 grid-rows-[auto_auto_minmax(0,1fr)] overflow-hidden bg-background">
      <AppHeader
        resultCount={search.jobs.length}
        companyCount={search.groups.length}
        capturedAt={search.capturedAt}
      />
      <section
        aria-label="Search controls"
        className="flex min-h-16 items-center gap-3 border-b border-border bg-background px-4 py-2 lg:px-6"
      >
        <SearchBar
          query={search.query}
          onQueryChange={search.setQuery}
          resultCount={search.jobs.length}
          companyCount={search.groups.length}
        />
        <Badge variant="outline" className="hidden shrink-0 border-border font-mono text-[9px] text-muted-foreground lg:inline-flex">
          <DatabaseIcon data-icon="inline-start" aria-hidden="true" />
          Static snapshot
        </Badge>
        <span className="sr-only" aria-live="polite">
          {search.jobs.length} jobs at {search.groups.length} companies
        </span>
      </section>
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
