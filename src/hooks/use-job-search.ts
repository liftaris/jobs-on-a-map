import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { createJobRepository } from '@/data/repository'
import type { Dataset, Job } from '@/data/types'
import { parseUrlState, serializeUrlState, type MobileView } from '@/lib/url-state'

export function useJobSearch(dataset: Dataset, complete = true) {
  const repository = useMemo(() => createJobRepository(dataset), [dataset])
  const initialState = useMemo(() => parseUrlState(window.location.search), [])
  const [query, setQuery] = useState(initialState.query)
  const [focusedCompanyId, setFocusedCompanyId] = useState<string | undefined>(
    initialState.companyId,
  )
  const [companyFocusRevision, setCompanyFocusRevision] = useState(0)
  const [view, setView] = useState<MobileView>(initialState.view)
  const [selectedJobId, setSelectedJobId] = useState<string | undefined>()
  const [highlightedCompanyId, setHighlightedCompanyId] = useState<string | undefined>()
  const deferredQuery = useDeferredValue(query)
  const companyFocusReturnRef = useRef<HTMLElement | null>(null)
  const jobFocusReturnRef = useRef<HTMLElement | null>(null)
  const jobFocusReturnIdRef = useRef<string | null>(null)
  const jobFocusFrameRef = useRef<number | undefined>(undefined)
  const previousDeferredQueryRef = useRef(deferredQuery)

  const cancelJobFocusRestoration = useCallback(() => {
    if (jobFocusFrameRef.current !== undefined) {
      window.cancelAnimationFrame(jobFocusFrameRef.current)
    }
    jobFocusFrameRef.current = undefined
  }, [])

  const restoreSelectedJobFocus = useCallback((previousSelectedJobId: string | undefined) => {
    const focusTarget = jobFocusReturnRef.current
    cancelJobFocusRestoration()

    jobFocusFrameRef.current = window.requestAnimationFrame(() => {
      jobFocusFrameRef.current = undefined
      if (focusTarget?.isConnected) {
        focusTarget.focus()
        return
      }

      const triggers = Array.from(
        document.querySelectorAll<HTMLElement>('[data-job-trigger-id]'),
      )
      const previousTrigger = triggers.find(
        (trigger) => trigger.dataset.jobTriggerId === previousSelectedJobId,
      )
      const searchInput = document.querySelector<HTMLElement>(
        '[aria-label="Search job titles or companies"]',
      )
      const nextFocusTarget = previousTrigger ?? triggers[0] ?? searchInput
      nextFocusTarget?.focus()
    })
  }, [cancelJobFocusRestoration])

  const jobs = useMemo(
    () => repository.search({ query: deferredQuery }),
    [deferredQuery, repository],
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
  useEffect(() => {
    const nextSearch = serializeUrlState({ query, companyId: focusedCompanyId, view })
    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`
    window.history.replaceState(null, '', nextUrl)
  }, [focusedCompanyId, query, view])

  useEffect(() => {
    if (complete && focusedCompanyId && !repository.getCompany(focusedCompanyId)) {
      setFocusedCompanyId(undefined)
      setHighlightedCompanyId(undefined)
      return
    }
    if (!complete) return

    setHighlightedCompanyId((currentCompanyId) =>
      currentCompanyId && !repository.getCompany(currentCompanyId)
        ? undefined
        : currentCompanyId,
    )
  }, [complete, focusedCompanyId, repository])

  useEffect(() => {
    const queryChanged = previousDeferredQueryRef.current !== deferredQuery
    previousDeferredQueryRef.current = deferredQuery

    if (!selectedJobId) return
    const removedFromDataset = complete && !dataset.jobs.some((job) => job.id === selectedJobId)
    const removedByFilter = queryChanged && !jobs.some((job) => job.id === selectedJobId)
    if (!removedFromDataset && !removedByFilter) return

    setSelectedJobId(undefined)
    restoreSelectedJobFocus(selectedJobId)
  }, [complete, dataset.jobs, deferredQuery, jobs, restoreSelectedJobFocus, selectedJobId])

  useEffect(() => () => cancelJobFocusRestoration(), [cancelJobFocusRestoration])

  const selectCompany = useCallback((nextCompanyId: string): void => {
    cancelJobFocusRestoration()
    if (document.activeElement instanceof HTMLElement) {
      companyFocusReturnRef.current = document.activeElement
    }
    setSelectedJobId(undefined)
    setFocusedCompanyId(nextCompanyId)
    setCompanyFocusRevision((revision) => revision + 1)
    setHighlightedCompanyId(nextCompanyId)
  }, [cancelJobFocusRestoration])

  const clearCompany = useCallback((): void => {
    const focusTarget = companyFocusReturnRef.current
    setFocusedCompanyId(undefined)
    setHighlightedCompanyId(undefined)
    window.requestAnimationFrame(() => {
      if (focusTarget?.isConnected) focusTarget.focus()
    })
  }, [])

  const selectJob = useCallback((job: Job): void => {
    cancelJobFocusRestoration()
    if (document.activeElement instanceof HTMLElement) {
      jobFocusReturnRef.current = document.activeElement
    }
    jobFocusReturnIdRef.current = job.id
    setSelectedJobId(job.id)
    setFocusedCompanyId(job.companyId)
    setCompanyFocusRevision((revision) => revision + 1)
    setHighlightedCompanyId(job.companyId)
  }, [cancelJobFocusRestoration])

  const selectRelatedJob = useCallback((job: Job): void => {
    cancelJobFocusRestoration()
    setSelectedJobId(job.id)
    setHighlightedCompanyId(job.companyId)
  }, [cancelJobFocusRestoration])

  const clearSelectedJob = useCallback((): void => {
    setSelectedJobId(undefined)
    restoreSelectedJobFocus(jobFocusReturnIdRef.current ?? selectedJobId)
  }, [restoreSelectedJobFocus, selectedJobId])

  return {
    query,
    setQuery,
    focusedCompanyId,
    companyFocusRevision,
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
