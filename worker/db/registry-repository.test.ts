import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'

import { approvedEmployerRegistry } from '../../src/data/approved-employer-registry'
import {
  getRegistryEmployer,
  listRegistryEmployers,
  readRegistrySnapshot,
  replaceEmployerRegistry,
} from './registry-repository'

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

  it('reconciles same-version removals and sequence swaps idempotently', async () => {
    const [firstFixture, secondFixture, removedFixture] = approvedEmployerRegistry
    if (!firstFixture || !secondFixture || !removedFixture) {
      throw new Error('Generated registry fixture is incomplete')
    }
    const first = { ...firstFixture, sequence: 1 }
    const second = { ...secondFixture, sequence: 2 }
    const removed = { ...removedFixture, sequence: 3 }
    const reordered = [
      { ...second, sequence: 1 },
      { ...first, sequence: 2 },
    ]

    await replaceEmployerRegistry(env.DB, [first, second, removed], 'registry-stable', '2026-08-07')
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO office_place_runs (
           id, company_id, run_trigger, registry_version, baseline_anchor_fingerprint,
           query_variant, state, outcome, selected_place_id, attempt_count,
           started_at, completed_at
         ) VALUES (
           'registry-place-run', ?, 'test', 'registry-stable', ?,
           'office', 'selected', 'selected', 'registry-place-id', 1, ?, ?
         )`,
      ).bind(first.id, 'a'.repeat(64), '2026-08-07T10:00:00.000Z', '2026-08-07T10:01:00.000Z'),
      env.DB.prepare(
        `INSERT INTO registry_place_state (
           company_id, place_id, selected_run_id, selected_at, registry_version,
           baseline_anchor_fingerprint, next_recheck_at, suppressed, updated_at
         ) VALUES (?, 'registry-place-id', 'registry-place-run', ?, 'registry-stable', ?, ?, 0, ?)`,
      ).bind(
        first.id,
        '2026-08-07T10:01:00.000Z',
        'a'.repeat(64),
        '2026-09-07T10:01:00.000Z',
        '2026-08-07T10:01:00.000Z',
      ),
    ])
    await replaceEmployerRegistry(env.DB, reordered, 'registry-stable', '2026-08-08')
    await replaceEmployerRegistry(env.DB, reordered, 'registry-stable', '2026-08-08')

    expect(await readRegistrySnapshot(env.DB)).toMatchObject({
      version: 'registry-stable',
      employers: [
        { id: second.id, sequence: 1 },
        { id: first.id, sequence: 2 },
      ],
    })
    expect(await getRegistryEmployer(env.DB, removed.id)).toBeNull()
    expect(
      await env.DB.prepare('SELECT company_id, place_id FROM registry_place_state').first(),
    ).toEqual({ company_id: first.id, place_id: 'registry-place-id' })
  })

  it('keeps a reviewed registry and runtime logo when the next seed omits it', async () => {
    const reviewed = approvedEmployerRegistry.find(({ logo }) => logo !== undefined)
    if (reviewed?.logo === undefined) throw new Error('Generated registry logo fixture is incomplete')
    const { logo, ...withoutLogo } = reviewed

    await replaceEmployerRegistry(env.DB, [reviewed], 'registry-logo', '2026-08-07')
    await replaceEmployerRegistry(env.DB, [withoutLogo], 'registry-logo', '2026-08-08')

    expect((await getRegistryEmployer(env.DB, reviewed.id))?.logo).toEqual(logo)
    expect(
      await env.DB.prepare('SELECT logo_json FROM companies WHERE id = ?').bind(reviewed.id).first('logo_json'),
    ).toBe(JSON.stringify(logo))
  })
})
