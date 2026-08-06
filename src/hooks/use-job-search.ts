import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createJobRepository } from '@/data/repository'
import type { Dataset, Job } from '@/data/types'
import { parseUrlState, serializeUrlState, type MobileView } from '@/lib/url-state'

export function useJobSearch(dataset: Dataset) {
  const repository = useMemo(() => createJobRepository(dataset), [dataset])
  const initialState = useMemo(() => parseUrlState(window.location.search), [])
  const [query, setQuery] = useState(initialState.query)
  const [focusedCompanyId, setFocusedCompanyId] = useState<string | undefined>(() =>
    initialState.companyId && repository.getCompany(initialState.companyId)
      ? initialState.companyId
      : undefined,
  )
  const [companyFocusRevision, setCompanyFocusRevision] = useState(0)
  const [view, setView] = useState<MobileView>(initialState.view)
  const [selectedJobId, setSelectedJobId] = useState<string | undefined>()
  const [highlightedCompanyId, setHighlightedCompanyId] = useState<string | undefined>()
  const companyFocusReturnRef = useRef<HTMLElement | null>(null)
  const jobFocusReturnRef = useRef<HTMLElement | null>(null)
  const jobFocusReturnIdRef = useRef<string | null>(null)
  const jobFocusFrameRef = useRef<number | undefined>(undefined)
  const previousQueryRef = useRef(query)

  const restoreSelectedJobFocus = useCallback((previousSelectedJobId: string | undefined) => {
    const focusTarget = jobFocusReturnRef.current
    if (jobFocusFrameRef.current !== undefined) {
      window.cancelAnimationFrame(jobFocusFrameRef.current)
    }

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
  }, [])

  const jobs = useMemo(() => repository.search({ query }), [query, repository])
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
    if (focusedCompanyId && !repository.getCompany(focusedCompanyId)) {
      setFocusedCompanyId(undefined)
      setHighlightedCompanyId(undefined)
      return
    }

    setHighlightedCompanyId((currentCompanyId) =>
      currentCompanyId && !repository.getCompany(currentCompanyId)
        ? undefined
        : currentCompanyId,
    )
  }, [focusedCompanyId, repository])

  useEffect(() => {
    const queryChanged = previousQueryRef.current !== query
    previousQueryRef.current = query

    if (!selectedJobId) return
    const removedFromDataset = !dataset.jobs.some((job) => job.id === selectedJobId)
    const removedByFilter = queryChanged && !jobs.some((job) => job.id === selectedJobId)
    if (!removedFromDataset && !removedByFilter) return

    setSelectedJobId(undefined)
    restoreSelectedJobFocus(selectedJobId)
  }, [dataset.jobs, jobs, query, restoreSelectedJobFocus, selectedJobId])

  useEffect(
    () => () => {
      if (jobFocusFrameRef.current !== undefined) {
        window.cancelAnimationFrame(jobFocusFrameRef.current)
      }
    },
    [],
  )

  function selectCompany(nextCompanyId: string): void {
    if (document.activeElement instanceof HTMLElement) {
      companyFocusReturnRef.current = document.activeElement
    }
    setFocusedCompanyId(nextCompanyId)
    setCompanyFocusRevision((revision) => revision + 1)
    setHighlightedCompanyId(nextCompanyId)
  }

  function clearCompany(): void {
    const focusTarget = companyFocusReturnRef.current
    setFocusedCompanyId(undefined)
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
    setSelectedJobId(undefined)
    restoreSelectedJobFocus(jobFocusReturnIdRef.current ?? selectedJobId)
  }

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
