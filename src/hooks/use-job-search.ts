import { useEffect, useMemo, useRef, useState } from 'react'
import { dataset } from '@/data/jobs'
import { createJobRepository } from '@/data/repository'
import type { Job } from '@/data/types'
import { parseUrlState, serializeUrlState, type MobileView } from '@/lib/url-state'

const repository = createJobRepository(dataset)

export function useJobSearch() {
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

  const jobs = useMemo(() => repository.search({ query, companyId }), [query, companyId])
  const groups = useMemo(() => repository.groupByCompany(jobs), [jobs])
  const selectedJob = useMemo(
    () => dataset.jobs.find((job) => job.id === selectedJobId),
    [selectedJobId],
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
    [selectedJob],
  )
  const selectedCompany = companyId ? repository.getCompany(companyId) : undefined

  useEffect(() => {
    const nextSearch = serializeUrlState({ query, companyId, view })
    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`
    window.history.replaceState(null, '', nextUrl)
  }, [query, companyId, view])

  useEffect(() => {
    setSelectedJobId((currentJobId) =>
      currentJobId && !jobs.some((job) => job.id === currentJobId)
        ? undefined
        : currentJobId,
    )
  }, [jobs])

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
    capturedAt: dataset.capturedAt,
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
