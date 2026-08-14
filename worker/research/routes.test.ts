import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'

import { handleOfficeAnchorResearchRequest } from './routes'

describe('office anchor research local routes', () => {
  it('returns 404 when the local token is absent or the bearer value differs', async () => {
    const request = new Request('https://app.test/api/local/office-anchor-research/status?runId=', {
      headers: { Authorization: 'Bearer local-token' },
    })

    await expect(handleOfficeAnchorResearchRequest(request, env as unknown as Parameters<typeof handleOfficeAnchorResearchRequest>[1])).resolves.toMatchObject({ status: 404 })
    await expect(handleOfficeAnchorResearchRequest(request, {
      ...env,
      OFFICE_ANCHOR_RESEARCH_TOKEN: 'local-token',
    } as unknown as Parameters<typeof handleOfficeAnchorResearchRequest>[1])).resolves.toMatchObject({ status: 400 })
  })

  it('rejects a wrong bearer token as not found', async () => {
    const response = await handleOfficeAnchorResearchRequest(
      new Request('https://app.test/api/local/office-anchor-research/status?runId=run-1', {
        headers: { Authorization: 'Bearer wrong' },
      }),
      { ...env, OFFICE_ANCHOR_RESEARCH_TOKEN: 'local-token' } as unknown as Parameters<typeof handleOfficeAnchorResearchRequest>[1],
    )

    expect(response.status).toBe(404)
  })

  it('does not expose malformed route input to the service binding', async () => {
    const service = {
      startResearch: vi.fn(),
      getResearchStatus: vi.fn(),
      cleanupResearch: vi.fn(),
    }
    const response = await handleOfficeAnchorResearchRequest(
      new Request('https://app.test/api/local/office-anchor-research/status?runId=', {
        headers: { Authorization: 'Bearer local-token' },
      }),
      {
        ...env,
        OFFICE_ANCHOR_RESEARCH_TOKEN: 'local-token',
        OFFICE_ANCHOR_RESEARCH: service,
      } as unknown as Parameters<typeof handleOfficeAnchorResearchRequest>[1],
    )

    expect(response.status).toBe(400)
    expect(service.getResearchStatus).not.toHaveBeenCalled()
  })

  it('rejects local start JSON bodies with extra keys before service RPC', async () => {
    const service = {
      startResearch: vi.fn(),
      getResearchStatus: vi.fn(),
      cleanupResearch: vi.fn(),
    }
    const response = await handleOfficeAnchorResearchRequest(
      new Request('https://app.test/api/local/office-anchor-research/start', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer local-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ companyId: 'company-1', extra: true }),
      }),
      {
        ...env,
        OFFICE_ANCHOR_RESEARCH_TOKEN: 'local-token',
        OFFICE_ANCHOR_RESEARCH: service,
      } as unknown as Parameters<typeof handleOfficeAnchorResearchRequest>[1],
    )

    expect(response.status).toBe(400)
    expect(service.startResearch).not.toHaveBeenCalled()
  })
})
