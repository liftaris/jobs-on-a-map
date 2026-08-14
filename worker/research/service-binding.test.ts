import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'

describe('office anchor research Worker service binding test override', () => {
  it('provides a deterministic local Miniflare stub so the pool starts without a deployed service', async () => {
    const response = await env.OFFICE_ANCHOR_RESEARCH.fetch('https://research.test/__stub')

    expect(response.status).toBe(501)
    await expect(response.json()).resolves.toEqual({ error: 'test research service stub' })
  })
})
