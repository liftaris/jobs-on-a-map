import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'

import { approvedEmployerRegistry } from '../../src/data/approved-employer-registry'
import {
  getCompanyAnchor,
  getCompanySource,
  getRuntimeCompany,
  listCompanySourceAliases,
  mergeRuntimeCompanies,
  resolveRuntimeCompany,
  setRuntimeCompanySuppressed,
  upsertCompanySource,
} from './company-repository'
import { replaceEmployerRegistry } from './registry-repository'

const T0 = '2026-08-13T12:00:00.000Z'
const T1 = '2026-08-13T12:01:00.000Z'
const T2 = '2026-08-13T12:02:00.000Z'

function runBeforeNextBatch(db: D1Database, beforeBatch: () => Promise<void>): D1Database {
  let pending = true
  return {
    prepare(query: string): D1PreparedStatement {
      return db.prepare(query)
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      if (pending) {
        pending = false
        await beforeBatch()
      }
      return db.batch<T>(statements)
    },
    exec(query: string): Promise<D1ExecResult> {
      return db.exec(query)
    },
    withSession(constraintOrBookmark?: D1SessionBookmark | D1SessionConstraint): D1DatabaseSession {
      return db.withSession(constraintOrBookmark)
    },
    dump(): Promise<ArrayBuffer> {
      return db.dump()
    },
  }
}

function resolve(
  adapterId: string,
  sourceEmployerId: string,
  observedName: string,
  observedDomain: string | null,
  companyId: string,
  observedAt = T0,
) {
  return resolveRuntimeCompany(
    env.DB,
    { adapterId, sourceEmployerId, observedName, observedDomain, observedAt },
    () => companyId,
  )
}

async function insertObservedJob(companyId: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO refresh_runs (
         id, registry_version, source, state, expected_count, settled_count,
         successful_count, failed_count, created_at, started_at, completed_at
       ) VALUES ('merge-run', 'merge-registry', 'test', 'completed', 1, 1, 1, 0, ?, ?, ?)`,
    ).bind(T0, T0, T1),
    env.DB.prepare(
      `INSERT INTO board_runs (
         run_id, company_id, sequence, provider, board_id, state, attempt_count,
         started_at, finished_at, fetched_at, job_count
       ) VALUES ('merge-run', ?, 1, 'greenhouse', 'merge-board', 'succeeded', 1, ?, ?, ?, 1)`,
    ).bind(companyId, T0, T1, T1),
    env.DB.prepare(
      `INSERT INTO jobs (
         id, company_id, provider, board_id, title, location_label, team, department,
         workplace_type, source, source_url, published_at, captured_at, borough,
         location_rule_id, location_rule_version, role_eligible, role_family,
         role_rule_id, role_rule_version, first_seen_at, last_seen_at, active
       ) VALUES (
         'merge-job', ?, 'greenhouse', 'merge-board', 'Software Engineer', 'New York, NY',
         NULL, NULL, 'hybrid', 'greenhouse', 'https://boards.greenhouse.io/merge/jobs/1',
         NULL, '2026-08-13', 'manhattan', 'location-v1', '1', 1, 'engineering',
         'role-v1', '1', ?, ?, 1
       )`,
    ).bind(companyId, T0, T1),
    env.DB.prepare(
      `INSERT INTO job_observations (run_id, company_id, job_id, observed_at)
       VALUES ('merge-run', ?, 'merge-job', ?)`,
    ).bind(companyId, T1),
  ])
}

describe('D1 dynamic company repository', () => {
  it('admits a company without a domain, source configuration, logo, or anchor', async () => {
    const resolution = await resolve('fake-a', 'source-1', 'No Domain Labs', null, 'company-no-domain')

    expect(resolution).toMatchObject({ created: true, aliasCreated: true })
    expect(resolution.company).toMatchObject({
      id: 'company-no-domain',
      displayName: 'No Domain Labs',
      canonicalDomain: null,
      logo: null,
      status: 'active',
      createdByAdapter: 'fake-a',
    })
    expect(await getCompanySource(env.DB, 'fake-a', 'source-1')).toBeNull()
    expect(await getCompanyAnchor(env.DB, 'company-no-domain')).toBeNull()
    expect(await listCompanySourceAliases(env.DB, 'company-no-domain')).toEqual([
      {
        adapterId: 'fake-a',
        sourceEmployerId: 'source-1',
        companyId: 'company-no-domain',
        observedName: 'No Domain Labs',
        observedDomain: null,
        firstSeenAt: T0,
        lastSeenAt: T0,
      },
    ])
  })

  it('resolves aliases before domains and keeps repeated admissions idempotent', async () => {
    const first = await resolve('fake-a', 'source-1', 'Alias First', null, 'company-alias')
    await resolve('fake-b', 'source-2', 'Domain Owner', 'domain-owner.com', 'company-domain')

    const repeated = await resolve(
      'fake-a',
      'source-1',
      'Alias First Renamed',
      'domain-owner.com',
      'must-not-be-created',
      T1,
    )

    expect(repeated).toMatchObject({ created: false, aliasCreated: false })
    expect(repeated.company.id).toBe(first.company.id)
    expect(await listCompanySourceAliases(env.DB, first.company.id)).toEqual([
      expect.objectContaining({
        adapterId: 'fake-a',
        sourceEmployerId: 'source-1',
        observedName: 'Alias First Renamed',
        observedDomain: 'domain-owner.com',
        firstSeenAt: T0,
        lastSeenAt: T1,
      }),
    ])
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS count FROM companies WHERE id = 'must-not-be-created'").first(),
    ).toEqual({ count: 0 })
  })

  it('follows an existing alias owner that merges before its observation update', async () => {
    const source = await resolve('fake-a', 'source-1', 'Alias Race Source', null, 'company-source')
    const target = await resolve('fake-b', 'source-2', 'Alias Race Target', null, 'company-target')
    const racedDb = runBeforeNextBatch(env.DB, async () => {
      const merged = await mergeRuntimeCompanies(env.DB, {
        sourceCompanyId: source.company.id,
        targetCompanyId: target.company.id,
        expectedSourceRevision: source.company.revision,
        expectedTargetRevision: target.company.revision,
        mergedAt: T1,
      })
      expect(merged.status).toBe('merged')
    })

    const result = await resolveRuntimeCompany(
      racedDb,
      {
        adapterId: 'fake-a',
        sourceEmployerId: 'source-1',
        observedName: 'Alias Race Renamed',
        observedDomain: null,
        observedAt: T2,
      },
      () => 'must-not-be-created',
    )

    expect(result).toMatchObject({
      company: { id: target.company.id, status: 'active', lastSeenAt: T2 },
      created: false,
      aliasCreated: false,
    })
    expect(await listCompanySourceAliases(env.DB, source.company.id)).toEqual([])
    expect(await listCompanySourceAliases(env.DB, target.company.id)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        adapterId: 'fake-a',
        sourceEmployerId: 'source-1',
        companyId: target.company.id,
        observedName: 'Alias Race Renamed',
        lastSeenAt: T2,
      }),
    ]))
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS count FROM companies WHERE id = 'must-not-be-created'").first(),
    ).toEqual({ count: 0 })
  })

  it('links different source aliases only through a validated canonical domain', async () => {
    const first = await resolve('fake-a', 'source-1', 'One Name', 'shared-company.com', 'company-shared')
    const second = await resolve('fake-b', 'source-2', 'A Different Name', 'shared-company.com', 'unused-id', T1)

    expect(second).toMatchObject({ created: false, aliasCreated: true })
    expect(second.company.id).toBe(first.company.id)
    expect(await listCompanySourceAliases(env.DB, first.company.id)).toHaveLength(2)
  })

  it('resolves a canonical domain through two company merges', async () => {
    const first = await resolve('fake-a', 'source-1', 'Domain First', 'merge-chain.example', 'company-first')
    const second = await resolve('fake-b', 'source-2', 'Domain Second', null, 'company-second')
    const third = await resolve('fake-c', 'source-3', 'Domain Third', null, 'company-third')

    expect(await mergeRuntimeCompanies(env.DB, {
      sourceCompanyId: first.company.id,
      targetCompanyId: second.company.id,
      expectedSourceRevision: first.company.revision,
      expectedTargetRevision: second.company.revision,
      mergedAt: T1,
    })).toMatchObject({ status: 'merged' })
    const currentSecond = await getRuntimeCompany(env.DB, second.company.id)
    if (currentSecond === null) throw new Error('Expected the first merge target')
    expect(await mergeRuntimeCompanies(env.DB, {
      sourceCompanyId: currentSecond.id,
      targetCompanyId: third.company.id,
      expectedSourceRevision: currentSecond.revision,
      expectedTargetRevision: third.company.revision,
      mergedAt: T2,
    })).toMatchObject({ status: 'merged' })

    const resolution = await resolve(
      'fake-d',
      'source-4',
      'Domain Final',
      'merge-chain.example',
      'must-not-be-created',
      T2,
    )

    expect(resolution).toMatchObject({
      company: { id: third.company.id, status: 'active' },
      created: false,
      aliasCreated: true,
    })
    expect(await listCompanySourceAliases(env.DB, third.company.id)).toHaveLength(4)
  })

  it('rejects domain merge chains that exceed the resolution bound', async () => {
    const companies = [
      await resolve('fake-a', 'source-1', 'Bound Zero', 'bounded-chain.example', 'company-0'),
      await resolve('fake-b', 'source-2', 'Bound One', null, 'company-1'),
      await resolve('fake-c', 'source-3', 'Bound Two', null, 'company-2'),
      await resolve('fake-d', 'source-4', 'Bound Three', null, 'company-3'),
      await resolve('fake-e', 'source-5', 'Bound Four', null, 'company-4'),
    ]

    for (let index = 0; index < companies.length - 1; index += 1) {
      const source = await getRuntimeCompany(env.DB, companies[index]!.company.id)
      const target = await getRuntimeCompany(env.DB, companies[index + 1]!.company.id)
      if (source === null || target === null) throw new Error('Expected bounded merge companies')
      expect(await mergeRuntimeCompanies(env.DB, {
        sourceCompanyId: source.id,
        targetCompanyId: target.id,
        expectedSourceRevision: source.revision,
        expectedTargetRevision: target.revision,
        mergedAt: T1,
      })).toMatchObject({ status: 'merged' })
    }

    await expect(resolve(
      'fake-f',
      'source-6',
      'Bound Overflow',
      'bounded-chain.example',
      'must-not-be-created',
      T2,
    )).rejects.toThrow(/Company merge chain exceeded the domain resolution limit/)
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS count FROM companies WHERE id = 'must-not-be-created'").first(),
    ).toEqual({ count: 0 })
  })

  it('follows a merge that commits after the domain read and before alias insertion', async () => {
    const source = await resolve('fake-a', 'source-1', 'Race Source', 'race-source.com', 'company-source')
    const target = await resolve('fake-b', 'source-2', 'Race Target', null, 'company-target')
    const racedDb = runBeforeNextBatch(env.DB, async () => {
      const merged = await mergeRuntimeCompanies(env.DB, {
        sourceCompanyId: source.company.id,
        targetCompanyId: target.company.id,
        expectedSourceRevision: source.company.revision,
        expectedTargetRevision: target.company.revision,
        mergedAt: T1,
      })
      expect(merged.status).toBe('merged')
    })

    const result = await resolveRuntimeCompany(
      racedDb,
      {
        adapterId: 'fake-c',
        sourceEmployerId: 'source-3',
        observedName: 'Race Source Renamed',
        observedDomain: 'race-source.com',
        observedAt: T2,
      },
      () => 'must-not-be-created',
    )

    expect(result).toMatchObject({
      company: { id: target.company.id, status: 'active' },
      created: false,
      aliasCreated: true,
    })
    expect(await listCompanySourceAliases(env.DB, source.company.id)).toEqual([])
    expect(await listCompanySourceAliases(env.DB, target.company.id)).toHaveLength(3)
    expect(
      await env.DB.prepare(
        `SELECT company_id FROM company_source_aliases
         WHERE adapter_id = 'fake-c' AND source_employer_id = 'source-3'`,
      ).first(),
    ).toEqual({ company_id: target.company.id })
  })

  it('prefers provisional duplicates to a name-only merge', async () => {
    const first = await resolve('fake-a', 'source-1', 'Same Name', null, 'company-one')
    const second = await resolve('fake-b', 'source-2', 'Same Name', null, 'company-two')

    expect(first.company.id).toBe('company-one')
    expect(second.company.id).toBe('company-two')
    expect(second.created).toBe(true)
  })

  it.each([
    'https://example.com',
    'example.com/path',
    'user@example.com',
    'example.com:443',
    'localhost',
    'company.local',
    '127.0.0.1',
    '127.1',
    '0x7f.0.0.1',
    '0177.0.0.1',
    'Example.com',
    ' example.com',
  ])('rejects non-canonical domain input %s', async (domain) => {
    await expect(resolve('fake-a', `source-${domain}`, 'Invalid Domain', domain, 'invalid')).rejects.toThrow(
      /canonical registrable domain/,
    )
  })

  it('stores source configuration separately and updates it idempotently', async () => {
    const { company } = await resolve('fake-a', 'source-1', 'Configured', null, 'company-configured')

    await upsertCompanySource(env.DB, {
      companyId: company.id,
      adapterId: 'greenhouse',
      sourceKey: 'configured-board',
      sourceConfig: { boardToken: 'configured-board' },
      observedAt: T0,
    })
    await upsertCompanySource(env.DB, {
      companyId: company.id,
      adapterId: 'greenhouse',
      sourceKey: 'configured-board',
      sourceConfig: { boardToken: 'configured-board', enabled: true },
      observedAt: T1,
    })

    expect(await getCompanySource(env.DB, 'greenhouse', 'configured-board')).toEqual({
      companyId: company.id,
      adapterId: 'greenhouse',
      sourceKey: 'configured-board',
      sourceConfig: { boardToken: 'configured-board', enabled: true },
      status: 'active',
      firstSeenAt: T0,
      lastSeenAt: T1,
    })
  })

  it('uses revision guards for suppression changes', async () => {
    const { company } = await resolve('fake-a', 'source-1', 'Suppressible', null, 'company-suppressible')

    const updated = await setRuntimeCompanySuppressed(env.DB, company.id, company.revision, true, T1)
    expect(updated).toMatchObject({ status: 'updated', company: { status: 'suppressed' } })
    expect(await setRuntimeCompanySuppressed(env.DB, company.id, company.revision, false, T2)).toEqual({
      status: 'rejected',
      reason: 'stale-or-invalid',
    })
  })

  it('merges explicitly, moves aliases, and preserves job and observation history', async () => {
    const source = await resolve('fake-a', 'source-1', 'Duplicate Company', null, 'company-source')
    const target = await resolve('fake-b', 'source-2', 'Canonical Company', null, 'company-target')
    await insertObservedJob(source.company.id)

    const result = await mergeRuntimeCompanies(env.DB, {
      sourceCompanyId: source.company.id,
      targetCompanyId: target.company.id,
      expectedSourceRevision: source.company.revision,
      expectedTargetRevision: target.company.revision,
      mergedAt: T2,
    })

    expect(result).toMatchObject({ status: 'merged', company: { id: 'company-source', status: 'merged' } })
    expect((await getRuntimeCompany(env.DB, source.company.id))?.mergedIntoCompanyId).toBe(target.company.id)
    expect(await listCompanySourceAliases(env.DB, target.company.id)).toHaveLength(2)
    expect(await env.DB.prepare("SELECT company_id FROM jobs WHERE id = 'merge-job'").first()).toEqual({
      company_id: source.company.id,
    })
    expect(
      await env.DB.prepare("SELECT company_id FROM job_observations WHERE job_id = 'merge-job'").first(),
    ).toEqual({ company_id: source.company.id })
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
  })

  it('rejects a stale merge revision while the target stays active', async () => {
    const source = await resolve('fake-a', 'source-1', 'Source', null, 'company-source')
    const target = await resolve('fake-b', 'source-2', 'Target', 'target.example', 'company-target')
    await insertObservedJob(source.company.id)
    await resolve(
      'fake-c',
      'source-3',
      'Target Renamed',
      'target.example',
      'must-not-be-created',
      T1,
    )

    expect(
      await mergeRuntimeCompanies(env.DB, {
        sourceCompanyId: source.company.id,
        targetCompanyId: target.company.id,
        expectedSourceRevision: source.company.revision,
        expectedTargetRevision: target.company.revision,
        mergedAt: T2,
      }),
    ).toEqual({ status: 'rejected', reason: 'stale-or-invalid' })
    expect((await getRuntimeCompany(env.DB, target.company.id))?.status).toBe('active')
    expect(await env.DB.prepare("SELECT company_id FROM jobs WHERE id = 'merge-job'").first()).toEqual({
      company_id: source.company.id,
    })
    expect(await listCompanySourceAliases(env.DB, source.company.id)).toHaveLength(1)
  })

  it('rejects a suppressed target with its current revision', async () => {
    const source = await resolve('fake-a', 'source-1', 'Source', null, 'company-source')
    const target = await resolve('fake-b', 'source-2', 'Target', null, 'company-target')
    await insertObservedJob(source.company.id)
    const suppression = await setRuntimeCompanySuppressed(
      env.DB,
      target.company.id,
      target.company.revision,
      true,
      T1,
    )
    if (suppression.status !== 'updated') throw new Error('Expected target suppression')

    expect(
      await mergeRuntimeCompanies(env.DB, {
        sourceCompanyId: source.company.id,
        targetCompanyId: target.company.id,
        expectedSourceRevision: source.company.revision,
        expectedTargetRevision: suppression.company.revision,
        mergedAt: T2,
      }),
    ).toEqual({ status: 'rejected', reason: 'stale-or-invalid' })
    expect(await env.DB.prepare("SELECT company_id FROM jobs WHERE id = 'merge-job'").first()).toEqual({
      company_id: source.company.id,
    })
    expect(await listCompanySourceAliases(env.DB, source.company.id)).toHaveLength(1)
  })

  it('rejects a self merge as an invalid target', async () => {
    const source = await resolve('fake-a', 'source-1', 'Source', null, 'company-source')

    expect(
      await mergeRuntimeCompanies(env.DB, {
        sourceCompanyId: source.company.id,
        targetCompanyId: source.company.id,
        expectedSourceRevision: source.company.revision,
        expectedTargetRevision: source.company.revision,
        mergedAt: T2,
      }),
    ).toEqual({ status: 'rejected', reason: 'invalid-target' })
  })

  it('keeps runtime-only companies when seed baseline data is upserted again', async () => {
    const dynamic = await resolve('fake-a', 'runtime-only', 'Runtime Only', null, 'company-runtime')
    const [exact, centroid] = [
      approvedEmployerRegistry.find(({ anchor }) => anchor.kind === 'exact')!,
      approvedEmployerRegistry.find(({ anchor }) => anchor.kind === 'borough-centroid')!,
    ]

    await replaceEmployerRegistry(env.DB, [exact, centroid], 'seed-baseline', '2026-08-13')

    expect(await getRuntimeCompany(env.DB, dynamic.company.id)).toEqual(dynamic.company)
    expect(await listCompanySourceAliases(env.DB, dynamic.company.id)).toHaveLength(1)
    expect(await getCompanyAnchor(env.DB, exact.id)).toMatchObject({
      companyId: exact.id,
      kind: exact.anchor.kind,
      address: exact.anchor.address,
      latitude: exact.anchor.latitude,
      longitude: exact.anchor.longitude,
      source: 'seed',
    })
    expect(await getCompanyAnchor(env.DB, centroid.id)).toMatchObject({
      companyId: centroid.id,
      kind: centroid.anchor.kind,
      address: centroid.anchor.address,
      latitude: centroid.anchor.latitude,
      longitude: centroid.anchor.longitude,
      source: 'seed',
    })
  })
})
