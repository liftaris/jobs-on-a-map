import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'

import { FEED_SCHEMA_VERSION } from '../../src/data/feed/protocol'
import {
  applyFailedBoard,
  applySuccessfulBoard,
  cancelRefreshRunForSourceDrift,
  claimBoardRunForConsumer,
  claimRunFinalization,
  commitPublication,
  createOrReuseRefreshRun,
  readRefreshRunSourceStatus,
  reserveRefreshRun,
  SourceSnapshotChangedError,
  listPublishedCompanies,
} from './repository'
import { readSourceSnapshot } from './source-snapshot-repository'
import {
  boardId,
  classified,
  job,
  seedCompany,
  snapshot,
  T0,
  T1,
  T2,
  T3,
} from '../test/normalized-seed'

describe('refresh repository with normalized company sources', () => {
  it('snapshots seeded companies first, then runtime-only active companies', async () => {
    await seedCompany(env.DB, { id: 'seed-two', sequence: 2 })
    await seedCompany(env.DB, { id: 'runtime-zeta', sequence: null })
    await seedCompany(env.DB, { id: 'seed-one', sequence: 1, anchor: false })

    const snapshot = await readSourceSnapshot(env.DB)

    expect(snapshot.companies.map(({ id, sequence, anchor }) => ({ id, sequence, anchored: Boolean(anchor) }))).toEqual([
      { id: 'seed-one', sequence: 1, anchored: false },
      { id: 'seed-two', sequence: 2, anchored: true },
      { id: 'runtime-zeta', sequence: 3, anchored: true },
    ])
  })

  it('enforces the temporary one-active-source-per-company direct ATS scope', async () => {
    const company = await seedCompany(env.DB, { id: 'single-source', sequence: 1 })

    await expect(
      env.DB
        .prepare(
          `INSERT INTO company_sources (
             adapter_id, source_key, company_id, source_config_json, status,
             first_seen_at, last_seen_at, revision
           ) VALUES ('lever', 'single-source-lever', ?, ?, 'active', ?, ?, 1)`,
        )
        .bind(
          company.id,
          JSON.stringify({
            sourceUrl: 'https://jobs.lever.co/single-source-lever',
            verifiedAt: '2026-08-13',
          }),
          T0,
          T0,
        )
        .run(),
    ).rejects.toThrow()
  })

  it('reserves board rows from current sources and rejects stale reservations', async () => {
    const company = await seedCompany(env.DB, { id: 'reservation', sequence: 1 })
    const staleSnapshot = [company]

    await env.DB
      .prepare(
        `UPDATE company_sources
         SET source_config_json = ?
         WHERE adapter_id = ? AND source_key = ?`,
      )
      .bind(
        JSON.stringify({
          sourceUrl: 'https://boards.greenhouse.io/reservation',
          verifiedAt: '2026-08-14',
        }),
        company.board.provider,
        boardId(company),
      )
      .run()

    await expect(
      reserveRefreshRun(env.DB, 'test', staleSnapshot, T1, () => 'run-stale-reservation'),
    ).rejects.toBeInstanceOf(SourceSnapshotChangedError)
    await expect(readRefreshRunSourceStatus(env.DB, 'run-stale-reservation')).resolves.toMatchObject({
      state: 'failed',
      current: false,
    })
  })

  it('publishes placed and addressed-unmapped companies without centroid or Place-ID state', async () => {
    const anchored = await seedCompany(env.DB, { id: 'anchored', sequence: 1 })
    const unanchored = await seedCompany(env.DB, { id: 'unanchored', sequence: 2, anchor: false })
    await env.DB
      .prepare(
        `INSERT INTO company_anchors (
           company_id, kind, confidence_level, label, address, borough, latitude,
           longitude, evidence_json, source, reviewed_at
         ) VALUES (?, 'exact', 2, 'New York office', '120 Broadway, New York, NY 10271',
           NULL, NULL, NULL, '[]', 'research', '2026-08-13')`,
      )
      .bind(unanchored.id)
      .run()
    const run = await createOrReuseRefreshRun(
      env.DB,
      'test',
      [anchored, unanchored],
      T0,
      () => 'run-publish-normalized',
    )

    for (const company of [anchored, unanchored]) {
      const claim = await claimBoardRunForConsumer(env.DB, run.id, company, T1)
      if (claim.status !== 'claimed') throw new Error(`Could not claim ${company.id}`)
      const jobs = [job(company)]
      expect(
        await applySuccessfulBoard(
          env.DB,
          run.id,
          company,
          snapshot(company, jobs),
          jobs.map(classified),
          claim.token,
          T2,
        ),
      ).toBe(true)
    }

    expect(await claimRunFinalization(env.DB, run.id, T3)).toBe(true)
    // The feed projection captured generation 2. A later address mutation must remain pending.
    await env.DB
      .prepare("UPDATE company_anchors SET confidence_level = 1 WHERE company_id = 'unanchored'")
      .run()
    expect(
      await commitPublication(env.DB, {
        runId: run.id,
        key: 'feeds/v2/run-publish-normalized.ndjson',
        schemaVersion: FEED_SCHEMA_VERSION,
        generatedAt: T3,
        totalCompanies: 2,
        totalJobs: 2,
        contentGeneration: 2,
      }),
    ).toBe(true)
    await expect(
      env.DB
        .prepare(
          `SELECT content_generation, published_generation
           FROM publication_state WHERE singleton_id = 1`,
        )
        .first(),
    ).resolves.toEqual({ content_generation: 3, published_generation: 2 })

    const companies = await listPublishedCompanies(env.DB, run.id)
    expect(companies).toHaveLength(2)
    expect(companies[0]?.company.location).toMatchObject({
      state: 'anchored',
      office: { kind: 'exact' },
    })
    expect(companies[1]?.company.location).toEqual({
      state: 'unanchored',
      office: {
        kind: 'exact',
        confidenceLevel: 1,
        label: 'New York office',
        address: '120 Broadway, New York, NY 10271',
        evidenceDate: '2026-08-13',
      },
    })
    expect(JSON.stringify(companies)).not.toMatch(/borough-centroid|city-centroid|officePlaceId/)
  })

  it('cancels in-flight work when an active source changes', async () => {
    const company = await seedCompany(env.DB, { id: 'drift', sequence: 1 })
    const run = await createOrReuseRefreshRun(env.DB, 'test', [company], T0, () => 'run-source-drift')
    const claim = await claimBoardRunForConsumer(env.DB, run.id, company, T1)
    if (claim.status !== 'claimed') throw new Error('Expected claim')

    await env.DB
      .prepare(
        `UPDATE company_sources
         SET source_config_json = ?
         WHERE adapter_id = ? AND source_key = ?`,
      )
      .bind(
        JSON.stringify({
          sourceUrl: 'https://boards.greenhouse.io/drift',
          verifiedAt: '2026-08-14',
        }),
        company.board.provider,
        boardId(company),
      )
      .run()

    expect(await readRefreshRunSourceStatus(env.DB, run.id)).toEqual({
      state: 'running',
      current: false,
    })
    await expect(cancelRefreshRunForSourceDrift(env.DB, run.id, T3)).resolves.toEqual({
      status: 'cancelled',
    })
    await expect(
      env.DB
        .prepare('SELECT state, error_code FROM board_runs WHERE run_id = ?')
        .bind(run.id)
        .first(),
    ).resolves.toEqual({ state: 'failed', error_code: 'source-drift' })
  })

  it('records failed boards and permits partial publication state', async () => {
    const company = await seedCompany(env.DB, { id: 'failed-board', sequence: 1 })
    const run = await createOrReuseRefreshRun(env.DB, 'test', [company], T0, () => 'run-failed-board')
    const claim = await claimBoardRunForConsumer(env.DB, run.id, company, T1)
    if (claim.status !== 'claimed') throw new Error('Expected claim')

    expect(
      await applyFailedBoard(
        env.DB,
        run.id,
        company,
        { code: 'provider-request-failed', message: 'provider failed' },
        claim.token,
        T2,
      ),
    ).toBe(true)
    expect(await claimRunFinalization(env.DB, run.id, T3)).toBe(true)
    expect(
      await commitPublication(env.DB, {
        runId: run.id,
        key: 'feeds/v2/run-failed-board.ndjson',
        schemaVersion: FEED_SCHEMA_VERSION,
        generatedAt: T3,
        totalCompanies: 0,
        totalJobs: 0,
        contentGeneration: 1,
      }),
    ).toBe(true)
    await expect(env.DB.prepare('SELECT state FROM refresh_runs WHERE id = ?').bind(run.id).first()).resolves.toEqual({
      state: 'partial',
    })
  })
})
