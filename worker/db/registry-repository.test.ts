import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'

import { approvedEmployerRegistry } from '../../src/data/approved-employer-registry'
import { getRegistryEmployer, listRegistryEmployers, replaceEmployerRegistry } from './registry-repository'

describe('D1 generated employer registry', () => {
  it('round-trips exact and centroid anchors in stable sequence order', async () => {
    const exact = approvedEmployerRegistry.find(({ anchor }) => anchor.kind === 'exact')!
    const centroid = approvedEmployerRegistry.find(({ anchor }) => anchor.kind === 'borough-centroid')!
    await replaceEmployerRegistry(env.DB, [centroid, exact], 'registry-test', '2026-08-07')

    const stored = await listRegistryEmployers(env.DB)
    expect(stored.map(({ id }) => id)).toEqual(
      [exact, centroid]
        .toSorted((left, right) => left.sequence - right.sequence)
        .map(({ id }) => id),
    )
    expect(stored.find(({ id }) => id === exact.id)?.anchor).toEqual(exact.anchor)
    expect(stored.find(({ id }) => id === centroid.id)?.anchor).toEqual(centroid.anchor)
  })

  it('deletes stale employers on replacement and returns null for unknown IDs', async () => {
    const [first, second] = approvedEmployerRegistry
    if (!first || !second) throw new Error('Generated registry fixture is incomplete')
    await replaceEmployerRegistry(env.DB, [first, second], 'registry-first', '2026-08-07')
    await replaceEmployerRegistry(env.DB, [second], 'registry-second', '2026-08-07')

    expect(await getRegistryEmployer(env.DB, first.id)).toBeNull()
    expect((await getRegistryEmployer(env.DB, second.id))?.id).toBe(second.id)
  })
})
