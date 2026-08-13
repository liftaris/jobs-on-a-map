import { act, fireEvent, render, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CompanyWithJobs } from '@/data/types'
import { JobList } from './job-list'

const laterGroup: CompanyWithJobs = {
  company: {
    id: 'later',
    name: 'Later Company',
    domain: 'later.example',
    logoPath: '/logos/later.svg',
    location: {
      state: 'anchored',
      office: {
        kind: 'exact',
        confidence: 'verified',
        label: 'Later office',
        address: '10 Broadway, New York, NY 10004',
        borough: 'manhattan',
        latitude: 40.704,
        longitude: -74.012,
        evidenceDate: '2026-08-07',
      },
    },
  },
  jobs: [
    {
      id: 'later-job',
      companyId: 'later',
      title: 'Software Engineer',
      locationLabel: 'New York, NY',
      workplaceType: 'hybrid',
      source: 'company',
      sourceUrl: 'https://later.example/jobs/software-engineer',
      capturedAt: '2026-08-07',
    },
  ],
}

const handlers = {
  onReset: vi.fn(),
  onSelectJob: vi.fn(),
  onHighlightCompany: vi.fn(),
}
const scrollIntoView = vi.fn()

function stubAnimationFrames() {
  const queuedFrames = new Map<number, FrameRequestCallback>()
  let nextFrameId = 1

  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const frameId = nextFrameId++
    queuedFrames.set(frameId, callback)
    return frameId
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((frameId) => {
    queuedFrames.delete(frameId)
  })

  return {
    pendingCount: () => queuedFrames.size,
    flushNext() {
      const nextFrame = queuedFrames.entries().next()
      if (nextFrame.done) throw new Error('No animation frame is queued')
      const [frameId, callback] = nextFrame.value
      queuedFrames.delete(frameId)
      act(() => callback(0))
    },
  }
}

function stubReducedMotion(matches: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(
      (query: string): MediaQueryList => ({
        matches,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
    ),
  )
}

function renderedViewport(container: HTMLElement): HTMLDivElement {
  const viewport = container.querySelector<HTMLDivElement>('[data-slot="scroll-area-viewport"]')
  if (!viewport) throw new Error('Expected the rendered Radix viewport')
  return viewport
}

function renderedGroup(container: HTMLElement): HTMLElement {
  const group = container.querySelector<HTMLElement>('[data-company-group="later"]')
  if (!group) throw new Error('Expected the Later Company group')
  return group
}

function stubViewportScroll(viewport: HTMLDivElement) {
  const scrollTo = vi.fn()
  Object.defineProperty(viewport, 'scrollTo', {
    configurable: true,
    value: scrollTo,
  })
  return scrollTo
}

beforeEach(() => {
  scrollIntoView.mockReset()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scrollIntoView,
  })
  stubReducedMotion(false)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})

describe('JobList progressive focus', () => {
  it('keeps a hidden focus request pending until the same revision becomes active', () => {
    const frames = stubAnimationFrames()
    const { container, rerender } = render(
      <JobList groups={[laterGroup]} active={false} {...handlers} />,
    )
    const header = within(renderedGroup(container)).getByRole('button', {
      name: /Later Company/,
    })
    fireEvent.click(header)
    expect(header).toHaveAttribute('aria-expanded', 'false')
    const scrollTo = stubViewportScroll(renderedViewport(container))

    rerender(
      <JobList
        groups={[laterGroup]}
        selectedCompanyId="later"
        companyFocusRevision={1}
        active={false}
        {...handlers}
      />,
    )

    expect(header).toHaveAttribute('aria-expanded', 'false')
    expect(frames.pendingCount()).toBe(0)
    expect(scrollTo).not.toHaveBeenCalled()
    expect(scrollIntoView).not.toHaveBeenCalled()

    rerender(
      <JobList
        groups={[laterGroup]}
        selectedCompanyId="later"
        companyFocusRevision={1}
        active
        {...handlers}
      />,
    )

    expect(header).toHaveAttribute('aria-expanded', 'true')
    expect(frames.pendingCount()).toBe(1)
    frames.flushNext()
    expect(scrollTo).toHaveBeenCalledOnce()
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('scrolls the owned viewport to the selected group with the sticky offset', () => {
    const frames = stubAnimationFrames()
    const { container } = render(
      <JobList
        groups={[laterGroup]}
        selectedCompanyId="later"
        companyFocusRevision={1}
        {...handlers}
      />,
    )
    const viewport = renderedViewport(container)
    const group = renderedGroup(container)
    const scrollTo = stubViewportScroll(viewport)
    Object.defineProperty(viewport, 'scrollTop', { configurable: true, value: 120 })
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 90, 500, 300))
    vi.spyOn(group, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 410, 500, 100))

    frames.flushNext()

    expect(scrollTo).toHaveBeenCalledWith({ top: 424, behavior: 'smooth' })
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it.each([
    { reducedMotion: true, expectedBehavior: 'instant' },
    { reducedMotion: false, expectedBehavior: 'smooth' },
  ])(
    'uses $expectedBehavior scrolling when reduced motion is $reducedMotion',
    ({ reducedMotion, expectedBehavior }) => {
      stubReducedMotion(reducedMotion)
      const frames = stubAnimationFrames()
      const { container } = render(
        <JobList
          groups={[laterGroup]}
          selectedCompanyId="later"
          companyFocusRevision={1}
          {...handlers}
        />,
      )
      const scrollTo = stubViewportScroll(renderedViewport(container))

      frames.flushNext()

      expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: expectedBehavior })
    },
  )

  it('scrolls the same company again for a new focus revision', () => {
    const frames = stubAnimationFrames()
    const { container, rerender } = render(
      <JobList
        groups={[laterGroup]}
        selectedCompanyId="later"
        companyFocusRevision={1}
        {...handlers}
      />,
    )
    const scrollTo = stubViewportScroll(renderedViewport(container))
    frames.flushNext()

    rerender(
      <JobList
        groups={[laterGroup]}
        selectedCompanyId="later"
        companyFocusRevision={2}
        {...handlers}
      />,
    )
    frames.flushNext()

    expect(scrollTo).toHaveBeenCalledTimes(2)
  })

  it('executes a pending focus request when the selected company arrives', () => {
    const frames = stubAnimationFrames()
    const { container, rerender } = render(
      <JobList groups={[]} selectedCompanyId="later" companyFocusRevision={1} {...handlers} />,
    )
    const viewport = renderedViewport(container)
    const scrollTo = stubViewportScroll(viewport)
    expect(frames.pendingCount()).toBe(0)

    rerender(
      <JobList
        groups={[laterGroup]}
        selectedCompanyId="later"
        companyFocusRevision={1}
        {...handlers}
      />,
    )

    expect(frames.pendingCount()).toBe(1)
    frames.flushNext()
    expect(scrollTo).toHaveBeenCalledOnce()
  })
})
