import { useEffect, useMemo, useRef, useState } from 'react'
import { createJobRepository } from '@/data/repository'
import type { Dataset, Job } from '@/data/types'
import { parseUrlState, serializeUrlState, type MobileView } from '@/lib/url-state'

export function useJobSearch(dataset: Dataset) {
  const repository = useMemo(() => createJobRepository(dataset), [dataset])
  const initialState = useMemo(() => parseUrlState(window.location.search), [])
  const [query, setQuery] = useState(initialState.query)
  const [companyId, setCompanyId] = useState<string | undefined>(() =>
    initialState.companyId && repository.getCompany(initialState.companyId)
      ? initialState.companyId
      : undefined,
  )
  const [view, setView] = useState<MobileView>(initialState.view)
  const [selectedJobId, setSelectedJobId] = useState<string | undefined>()
  const [highlightedCompanyId, setHighlightedCompanyId] = useState<string | undefined>()
  const companyFocusReturnRef = useRef<HTMLElement | null>(null)
  const jobFocusReturnRef = useRef<HTMLElement | null>(null)
  const jobFocusReturnIdRef = useRef<string | null>(null)
  const previousFilterRef = useRef({ query, companyId })

  const jobs = useMemo(
    () => repository.search({ query, companyId }),
    [companyId, query, repository],
  )
  const groups = useMemo(() => repository.groupByCompany(jobs), [jobs, repository])
  const selectedJob = useMemo(
    () => dataset.jobs.find((job) => job.id === selectedJobId),
    [dataset.jobs, selectedJobId],
  )
  const selectedJobCompany = selectedJob ? repository.getCompany(selectedJob.companyId) : undefined
  const selectedCompanyJobs = useMemo(
    () =>
      selectedJob
        ? dataset.jobs
            .filter(
              (job) => job.companyId === selectedJob.companyId && job.id !== selectedJob.id,
            )
            .toSorted((left, right) => left.title.localeCompare(right.title))
        : [],
    [dataset.jobs, selectedJob],
  )
  const selectedCompany = companyId ? repository.getCompany(companyId) : undefined

  useEffect(() => {
    const nextSearch = serializeUrlState({ query, companyId, view })
    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`
    window.history.replaceState(null, '', nextUrl)
  }, [query, companyId, view])

  useEffect(() => {
    if (companyId && !repository.getCompany(companyId)) {
      setCompanyId(undefined)
      setHighlightedCompanyId(undefined)
      return
    }

    setHighlightedCompanyId((currentCompanyId) =>
      currentCompanyId && !repository.getCompany(currentCompanyId)
        ? undefined
        : currentCompanyId,
    )
  }, [companyId, repository])

  useEffect(() => {
    const previousFilter = previousFilterRef.current
    const filterChanged =
      previousFilter.query !== query || previousFilter.companyId !== companyId
    previousFilterRef.current = { query, companyId }

    setSelectedJobId((currentJobId) => {
      if (!currentJobId) return currentJobId
      if (!dataset.jobs.some((job) => job.id === currentJobId)) return undefined
      if (filterChanged && !jobs.some((job) => job.id === currentJobId)) return undefined
      return currentJobId
    })
  }, [companyId, dataset.jobs, jobs, query])

  function selectCompany(nextCompanyId: string): void {
    if (document.activeElement instanceof HTMLElement) {
      companyFocusReturnRef.current = document.activeElement
    }
    setCompanyId(nextCompanyId)
    setHighlightedCompanyId(nextCompanyId)
  }

  function clearCompany(): void {
    const focusTarget = companyFocusReturnRef.current
    setCompanyId(undefined)
    setHighlightedCompanyId(undefined)
    window.requestAnimationFrame(() => {
      if (focusTarget?.isConnected) focusTarget.focus()
    })
  }

  function selectJob(job: Job): void {
    if (document.activeElement instanceof HTMLElement) {
      jobFocusReturnRef.current = document.activeElement
    }
    jobFocusReturnIdRef.current = job.id
    setSelectedJobId(job.id)
    setHighlightedCompanyId(job.companyId)
  }

  function selectRelatedJob(job: Job): void {
    setSelectedJobId(job.id)
    setHighlightedCompanyId(job.companyId)
  }

  function clearSelectedJob(): void {
    const focusTarget = jobFocusReturnRef.current
    setSelectedJobId(undefined)
    window.requestAnimationFrame(() => {
      if (focusTarget?.isConnected) {
        focusTarget.focus()
        return
      }
      const trigger = document.querySelector<HTMLElement>(
        `[data-job-trigger-id="${jobFocusReturnIdRef.current ?? ''}"]`,
      )
      trigger?.focus()
    })
  }

  return {
    query,
    setQuery,
    companyId,
    selectedCompany,
    selectCompany,
    clearCompany,
    view,
    setView,
    jobs,
    groups,
    selectedJob,
    selectedJobCompany,
    selectedCompanyJobs,
    selectJob,
    selectRelatedJob,
    clearSelectedJob,
    highlightedCompanyId,
    setHighlightedCompanyId,
  }
}
