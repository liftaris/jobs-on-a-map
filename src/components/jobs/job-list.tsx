import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ScrollArea } from '@/components/ui/scroll-area'
import type { CompanyWithJobs, Job } from '@/data/types'
import { CompanyGroupHeader } from './company-group-header'
import { EmptyResults } from './empty-results'
import { JobCard } from './job-card'

function handleListNavigation(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return

  const target = event.target
  if (!(target instanceof HTMLElement)) return
  const currentItem = target.closest<HTMLElement>('[data-job-list-navigation-item]')
  if (!currentItem || !event.currentTarget.contains(currentItem)) return

  const targets = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('[data-job-list-navigation-target]'),
  ).filter((item) => item.getClientRects().length > 0)
  const currentTarget = currentItem.matches('[data-job-list-navigation-target]')
    ? currentItem
    : currentItem.querySelector<HTMLElement>('[data-job-list-navigation-target]')
  const currentIndex = currentTarget ? targets.indexOf(currentTarget) : -1
  if (currentIndex < 0 || targets.length === 0) return

  event.preventDefault()
  const direction = event.key === 'ArrowDown' ? 1 : -1
  const nextIndex = (currentIndex + direction + targets.length) % targets.length
  targets[nextIndex]?.focus()
}

export type JobListProps = {
  groups: CompanyWithJobs[]
  active?: boolean
  selectedCompanyId?: string
  companyFocusRevision?: number
  onReset: () => void
  onSelectJob: (job: Job) => void
  onHighlightCompany: (companyId?: string) => void
}

export function JobList({
  groups,
  active = true,
  selectedCompanyId,
  companyFocusRevision = 0,
  onReset,
  onSelectJob,
  onHighlightCompany,
}: JobListProps) {
  const [collapsedCompanyIds, setCollapsedCompanyIds] = useState<Set<string>>(() => new Set())
  const viewportRef = useRef<HTMLDivElement>(null)
  const groupRefs = useRef(new Map<string, HTMLElement>())
  const handledFocusRef = useRef<string | undefined>(undefined)
  const selectedGroupAvailable = groups.some(({ company }) => company.id === selectedCompanyId)

  useEffect(() => {
    if (!active || !selectedCompanyId || !selectedGroupAvailable) return
    const focusKey = `${selectedCompanyId}:${companyFocusRevision}`
    if (handledFocusRef.current === focusKey) return

    setCollapsedCompanyIds((current) => {
      if (!current.has(selectedCompanyId)) return current
      const next = new Set(current)
      next.delete(selectedCompanyId)
      return next
    })

    const frame = window.requestAnimationFrame(() => {
      const viewport = viewportRef.current
      const target = groupRefs.current.get(selectedCompanyId)
      if (!viewport || !target) return
      const viewportRect = viewport.getBoundingClientRect()
      const targetRect = target.getBoundingClientRect()
      const top = Math.max(0, viewport.scrollTop + targetRect.top - viewportRect.top - 16)
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'instant'
        : 'smooth'
      viewport.scrollTo({ top, behavior })
      handledFocusRef.current = focusKey
    })
    return () => window.cancelAnimationFrame(frame)
  }, [active, companyFocusRevision, selectedCompanyId, selectedGroupAvailable])

  const toggleCompany = (companyId: string) => {
    setCollapsedCompanyIds((current) => {
      const next = new Set(current)
      if (next.has(companyId)) next.delete(companyId)
      else next.add(companyId)
      return next
    })
  }

  return (
    <ScrollArea
      viewportRef={viewportRef}
      className="@container/job-list h-full min-w-0 bg-transparent"
    >
      <div
        className="flex min-w-0 flex-col gap-4 p-4 pb-24 @sm/job-list:p-5 @sm/job-list:pb-8"
        onKeyDown={handleListNavigation}
      >
        {groups.length === 0 ? <EmptyResults onReset={onReset} /> : null}
        {groups.map(({ company, jobs }) => {
          const isSelected = company.id === selectedCompanyId
          const expanded = !collapsedCompanyIds.has(company.id)

          return (
            <section
              key={company.id}
              ref={(node) => {
                if (node) groupRefs.current.set(company.id, node)
                else groupRefs.current.delete(company.id)
              }}
              data-company-group={company.id}
              aria-labelledby={`company-${company.id}`}
              className="relative min-w-0 scroll-mt-4 rounded-xl border border-border/80 bg-card/65 shadow-sm"
            >
              <CompanyGroupHeader
                company={company}
                jobCount={jobs.length}
                expanded={expanded}
                selected={isSelected}
                onToggle={() => toggleCompany(company.id)}
                onHighlight={onHighlightCompany}
              />
              <div
                id={`company-jobs-${company.id}`}
                hidden={!expanded}
                className="divide-y divide-border/70 rounded-b-[inherit]"
              >
                {jobs.map((job) => (
                  <JobCard
                    key={job.id}
                    job={job}
                    company={company}
                    onSelect={onSelectJob}
                    onHighlight={onHighlightCompany}
                  />
                ))}
              </div>
            </section>
          )
        })}
      </div>
    </ScrollArea>
  )
}
