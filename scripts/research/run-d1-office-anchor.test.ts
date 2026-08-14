import { describe, expect, it, vi } from 'vitest'
import {
  renderDriverResult,
  runD1OfficeAnchorResearch,
} from './run-d1-office-anchor'

describe('D1 office anchor research local driver', () => {
  it('calls the application Worker and prints only bounded proposal fields', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      const value = String(url)
      if (value.endsWith('/api/local/office-anchor-research/start')) {
        return Response.json({
          status: 'dispatched',
          run: { id: 'run-1', companyId: 'company-1', state: 'running', terminalCode: null },
        })
      }
      return Response.json({
        run: { id: 'run-1', companyId: 'company-1', state: 'pending-review', terminalCode: null },
        proposal: {
          address: '120 Broadway, New York, NY 10271',
          claimedConfidence: 'likely',
          evidence: [{ evidenceId: 'ev_one', url: 'https://example.com/office', sourceDomain: 'example.com' }],
        },
      })
    })

    const result = await runD1OfficeAnchorResearch({
      origin: 'https://app.test',
      token: 'local-token',
      deadlineMilliseconds: 1_000,
      fetcher: fetcher as unknown as typeof fetch,
      sleep: async () => undefined,
    })

    expect(fetcher).toHaveBeenCalledTimes(2)
    const report = renderDriverResult(result)
    expect(report).toContain('"runId": "run-1"')
    expect(report).toContain('"address": "120 Broadway, New York, NY 10271"')
    expect(report).not.toMatch(/raw|reasoning|prompt|credential|private|<html>|token/i)
  })

  it('uses a bounded deadline instead of a fixed completion sleep', async () => {
    let current = 0
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      const value = String(url)
      if (value.endsWith('/api/local/office-anchor-research/start')) {
        return Response.json({
          status: 'dispatched',
          run: { id: 'run-1', companyId: 'company-1', state: 'running', terminalCode: null },
        })
      }
      return Response.json({
        run: { id: 'run-1', companyId: 'company-1', state: 'running', terminalCode: null },
        proposal: null,
      })
    })

    await expect(runD1OfficeAnchorResearch({
      origin: 'https://app.test',
      token: 'local-token',
      deadlineMilliseconds: 1,
      fetcher: fetcher as unknown as typeof fetch,
      now: () => {
        current += 1
        return current
      },
      sleep: async () => undefined,
    })).rejects.toThrow('Research polling timed out')
  })

  it('resumes the existing leased run when admission reports busy', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      const value = String(url)
      if (value.endsWith('/api/local/office-anchor-research/start')) {
        return Response.json({
          status: 'busy',
          companyId: 'company-1',
          runId: 'run-existing',
        })
      }
      return Response.json({
        run: {
          id: 'run-existing',
          companyId: 'company-1',
          state: 'closed',
          terminalCode: 'no-result',
        },
        proposal: null,
      })
    })

    await expect(runD1OfficeAnchorResearch({
      origin: 'https://app.test',
      token: 'local-token',
      companyId: 'company-1',
      deadlineMilliseconds: 1_000,
      fetcher: fetcher as unknown as typeof fetch,
      sleep: async () => undefined,
    })).resolves.toMatchObject({
      run: { id: 'run-existing', state: 'closed' },
    })
  })
})
