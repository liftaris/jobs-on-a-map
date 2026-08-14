import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'

import { publishFinalizedRun } from './publish'
import { publishFinalizedRunOnly } from './finalize'

describe('finalized publication', () => {
  it('delegates to the feed publisher without scheduling Place-ID work', async () => {
    const publish = vi.fn<typeof publishFinalizedRun>(async () => ({
      runId: 'run-finalized',
      key: 'feeds/v2/run-finalized.ndjson',
      generatedAt: '2026-08-13T12:00:00.000Z',
      companyCount: 1,
      jobCount: 1,
      errorCount: 0,
      bytes: 128,
    }))

    await expect(
      publishFinalizedRunOnly(env, 'run-finalized', { publish }),
    ).resolves.toBeUndefined()

    expect(publish).toHaveBeenCalledOnce()
    expect(publish).toHaveBeenCalledWith(env, 'run-finalized')
  })
})
