import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import { afterEach, describe, expect, it } from 'vitest'

import {
  applyOfficeAddressesFromFile,
  type ApplyOfficeAddressesSummary,
} from './apply-office-addresses'

const temporaryDirectories: string[] = []
const FOUND_ON = '2026-08-09'
const execFileAsync = promisify(execFile)

type JsonRecord = Record<string, unknown>
type DiscoveryAddress = {
  id: string
  label: string
  address: string
  borough: string
  latitude: number
  longitude: number
  sourceUrl: string
}

function centroidAnchor(): JsonRecord {
  return {
    kind: 'borough-centroid',
    confidence: 'borough',
    label: 'Manhattan',
    address: null,
    borough: 'manhattan',
    latitude: 40.7831,
    longitude: -73.9712,
    evidence: [
      {
        url: 'https://boards.example/jobs/example-role',
        kind: 'posting-location',
        verifiedAt: '2026-08-07',
      },
    ],
    reviewedAt: '2026-08-07',
  }
}

function exactAnchor(): JsonRecord {
  return {
    kind: 'exact',
    confidence: 'verified',
    label: 'Stored office',
    address: '10 Broadway, New York, NY 10004',
    borough: 'manhattan',
    latitude: 40.704,
    longitude: -74.012,
    evidence: [
      {
        url: 'https://stored.example/office',
        kind: 'office',
        verifiedAt: '2026-08-07',
      },
    ],
    reviewedAt: '2026-08-07',
  }
}

function employer(id: string, anchor: JsonRecord): JsonRecord {
  return {
    id,
    name: `${id} Incorporated`,
    domain: `${id}.example`,
    board: {
      provider: 'greenhouse',
      boardToken: id,
      sourceUrl: `https://boards-api.greenhouse.io/v1/boards/${id}/jobs?content=false`,
      verifiedAt: '2026-08-07',
    },
    representativeRole: {
      providerJobId: `${id}-job`,
      title: 'Software Engineer',
      location: 'New York, NY',
      url: `https://boards.greenhouse.io/${id}/jobs/${id}-job`,
      roleFamily: 'engineering',
      ruleId: 'include.engineering',
      ruleVersion: '2026-08-07.1',
    },
    anchor,
  }
}

function seedFile(employers: JsonRecord[]): JsonRecord {
  return {
    schemaVersion: 1,
    reviewedOn: '2026-08-07',
    minimumPublishedCount: 21,
    employers,
  }
}

function discoveryAddress(id: string): DiscoveryAddress {
  return {
    id,
    label: 'Likely New York office',
    address: '123 Example Street, New York, NY 10001',
    borough: 'manhattan',
    latitude: 40.75,
    longitude: -73.99,
    sourceUrl: 'https://directory.example/companies/example-office',
  }
}

function discoveryFile(addresses: unknown[]): JsonRecord {
  return { schemaVersion: 1, foundOn: FOUND_ON, addresses }
}

async function temporaryFiles(seed: unknown, discovery: unknown) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'joam-office-addresses-'))
  temporaryDirectories.push(directory)
  const seedPath = path.join(directory, 'employer-seeds.json')
  const discoveryPath = path.join(directory, 'discovery.json')
  await Promise.all([
    writeFile(seedPath, `${JSON.stringify(seed, null, 2)}\n`),
    writeFile(discoveryPath, `${JSON.stringify(discovery, null, 2)}\n`),
  ])
  return { seedPath, discoveryPath }
}

async function readJson(filePath: string): Promise<JsonRecord> {
  return JSON.parse(await readFile(filePath, 'utf8')) as JsonRecord
}

function employersFrom(seed: JsonRecord): JsonRecord[] {
  return seed.employers as JsonRecord[]
}

async function applyInChildProcess(
  seedPath: string,
  discoveryPath: string,
): Promise<ApplyOfficeAddressesSummary> {
  const moduleUrl = pathToFileURL(path.resolve('scripts/curation/apply-office-addresses.ts')).href
  const script = `
    import { applyOfficeAddressesFromFile } from ${JSON.stringify(moduleUrl)}
    console.log(JSON.stringify(await applyOfficeAddressesFromFile(${JSON.stringify(seedPath)}, ${JSON.stringify(discoveryPath)})))
  `
  const { stdout } = await execFileAsync('bun', ['-e', script])
  return JSON.parse(stdout.trim()) as ApplyOfficeAddressesSummary
}

async function waitForClaimCount(directory: string, count: number): Promise<void> {
  const deadline = Date.now() + 2_000
  while ((await readdir(directory)).length < count) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${count} lock claims`)
    await sleep(10)
  }
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
  )
})

describe('applyOfficeAddressesFromFile', () => {
  it('serializes concurrent updates through aliases of the same seed file', async () => {
    const firstDiscovery = discoveryAddress('first')
    const secondDiscovery = {
      ...discoveryAddress('second'),
      label: 'Likely Brooklyn office',
      address: '456 Second Street, Brooklyn, NY 11201',
      borough: 'brooklyn',
      latitude: 40.69,
      longitude: -73.99,
    }
    const { seedPath, discoveryPath } = await temporaryFiles(
      seedFile([
        employer('first', centroidAnchor()),
        employer('second', centroidAnchor()),
      ]),
      discoveryFile([firstDiscovery]),
    )
    const seedAliasPath = path.join(path.dirname(seedPath), 'employer-seeds-alias.json')
    const secondDiscoveryPath = path.join(path.dirname(seedPath), 'second-discovery.json')
    await Promise.all([
      symlink(seedPath, seedAliasPath),
      writeFile(secondDiscoveryPath, `${JSON.stringify(discoveryFile([secondDiscovery]), null, 2)}\n`),
    ])

    const lockPath = `${seedPath}.lock`
    await mkdir(lockPath)
    const holder = spawn('bun', ['-e', 'setInterval(() => {}, 1_000)'], { stdio: 'ignore' })
    const holderExited = once(holder, 'exit')
    if (holder.pid === undefined) throw new Error('Lock-holder process did not start')
    await writeFile(path.join(lockPath, `claim-${holder.pid}-test-holder`), '1\n')

    const summariesPromise = Promise.all([
      applyInChildProcess(seedPath, discoveryPath),
      applyInChildProcess(seedAliasPath, secondDiscoveryPath),
    ])
    try {
      await waitForClaimCount(lockPath, 3)
    } finally {
      holder.kill()
      await holderExited
    }
    const summaries = await summariesPromise

    expect([summaries[0]?.applied, summaries[1]?.applied]).toEqual([1, 1])
    expect(summaries[0]!.applied + summaries[1]!.applied).toBe(2)
    const persisted = employersFrom(await readJson(seedPath))
    expect(persisted.map(({ anchor }) => anchor)).toEqual([
      expect.objectContaining({
        kind: 'exact',
        label: firstDiscovery.label,
        address: firstDiscovery.address,
      }),
      expect.objectContaining({
        kind: 'exact',
        label: secondDiscovery.label,
        address: secondDiscovery.address,
      }),
    ])
  })

  it('accepts latitude 40.925 and preserves an unrelated seed semantically', async () => {
    const target = employer('target', centroidAnchor())
    const unrelated = employer('unrelated', centroidAnchor())
    const discovery = discoveryAddress('target')
    discovery.latitude = 40.925
    const { seedPath, discoveryPath } = await temporaryFiles(
      seedFile([target, unrelated]),
      discoveryFile([discovery]),
    )

    await expect(applyOfficeAddressesFromFile(seedPath, discoveryPath)).resolves.toEqual({
      input: 1,
      applied: 1,
      skippedExisting: 0,
      unresolvedCentroids: 1,
    })

    const persistedSeed = await readJson(seedPath)
    expect(persistedSeed.reviewedOn).toBe(FOUND_ON)
    const persisted = employersFrom(persistedSeed)
    expect(persisted[0]?.anchor).toEqual({
      kind: 'exact',
      confidence: 'likely',
      label: 'Likely New York office',
      address: '123 Example Street, New York, NY 10001',
      borough: 'manhattan',
      latitude: 40.925,
      longitude: -73.99,
      evidence: [
        {
          url: 'https://directory.example/companies/example-office',
          kind: 'office-address',
          verifiedAt: FOUND_ON,
        },
      ],
      reviewedAt: FOUND_ON,
    })
    expect(persisted[1]).toEqual(unrelated)
  })

  it('unconditionally skips malformed replacement fields for an existing exact anchor', async () => {
    const storedAnchor = exactAnchor()
    const seed = seedFile([employer('stored', storedAnchor)])
    const replacement = {
      id: 'stored',
      label: '',
      address: 123,
      borough: 'not-a-borough',
      latitude: 'north',
      longitude: null,
      sourceUrl: 'http://directory.example/replacement',
      undeclared: 'ignored for an exact cache hit',
    }
    const { seedPath, discoveryPath } = await temporaryFiles(seed, discoveryFile([replacement]))

    await expect(applyOfficeAddressesFromFile(seedPath, discoveryPath)).resolves.toEqual({
      input: 1,
      applied: 0,
      skippedExisting: 1,
      unresolvedCentroids: 0,
    })

    expect(await readJson(seedPath)).toEqual(seed)
  })

  it('is idempotent when the same discovery is rerun', async () => {
    const { seedPath, discoveryPath } = await temporaryFiles(
      seedFile([employer('target', centroidAnchor())]),
      discoveryFile([discoveryAddress('target')]),
    )

    await applyOfficeAddressesFromFile(seedPath, discoveryPath)
    const afterFirstRun = await readFile(seedPath)
    const statAfterFirstRun = await stat(seedPath)

    await expect(applyOfficeAddressesFromFile(seedPath, discoveryPath)).resolves.toEqual({
      input: 1,
      applied: 0,
      skippedExisting: 1,
      unresolvedCentroids: 0,
    })
    const statAfterSecondRun = await stat(seedPath)
    expect(await readFile(seedPath)).toEqual(afterFirstRun)
    expect(statAfterSecondRun.ino).toBe(statAfterFirstRun.ino)
    expect(statAfterSecondRun.mtimeMs).toBe(statAfterFirstRun.mtimeMs)
  })

  it('recovers a stale lock owned by a dead process', async () => {
    const { seedPath, discoveryPath } = await temporaryFiles(
      seedFile([employer('target', centroidAnchor())]),
      discoveryFile([discoveryAddress('target')]),
    )
    const lockPath = `${seedPath}.lock`
    await mkdir(lockPath)
    await writeFile(path.join(lockPath, 'claim-2147483647-stale'), '1\n')

    await expect(applyOfficeAddressesFromFile(seedPath, discoveryPath)).resolves.toMatchObject({
      applied: 1,
    })
    await expect(stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('recovers malformed lock metadata left before owner registration', async () => {
    const { seedPath, discoveryPath } = await temporaryFiles(
      seedFile([employer('target', centroidAnchor())]),
      discoveryFile([discoveryAddress('target')]),
    )
    const lockPath = `${seedPath}.lock`
    await mkdir(lockPath)
    await writeFile(path.join(lockPath, 'owner'), '')

    await expect(applyOfficeAddressesFromFile(seedPath, discoveryPath)).resolves.toMatchObject({
      applied: 1,
    })
    await expect(stat(lockPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it.each([
    {
      name: 'an unknown employer ID',
      change(_seed: JsonRecord, discovery: JsonRecord) {
        discovery.addresses = [discoveryAddress('target'), discoveryAddress('unknown')]
      },
      error: /unknown employer id.*unknown/i,
    },
    {
      name: 'a malformed discovery record',
      change(_seed: JsonRecord, discovery: JsonRecord) {
        const malformed = discoveryAddress('second')
        malformed.latitude = 40.930_001
        discovery.addresses = [discoveryAddress('target'), malformed]
      },
      error: /latitude/i,
    },
    {
      name: 'an undeclared discovery field',
      change(_seed: JsonRecord, discovery: JsonRecord) {
        discovery.note = 'not in the schema'
      },
      error: /undeclared key/i,
    },
    {
      name: 'a malformed seed employer',
      change(seed: JsonRecord, _discovery: JsonRecord) {
        const seedEmployers = employersFrom(seed)
        const anchor = seedEmployers[1]?.anchor as JsonRecord
        anchor.label = ' Manhattan'
      },
      error: /label/i,
    },
  ])('leaves the seed file unchanged for $name', async ({ change, error }) => {
    const seed = seedFile([
      employer('target', centroidAnchor()),
      employer('second', centroidAnchor()),
    ])
    const discovery = discoveryFile([
      discoveryAddress('target'),
      discoveryAddress('second'),
    ])
    change(seed, discovery)
    const { seedPath, discoveryPath } = await temporaryFiles(seed, discovery)
    const before = await readFile(seedPath, 'utf8')

    await expect(applyOfficeAddressesFromFile(seedPath, discoveryPath)).rejects.toThrow(error)
    expect(await readFile(seedPath, 'utf8')).toBe(before)
    await expect(stat(`${seedPath}.lock`)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects duplicate discovery IDs without writing', async () => {
    const seed = seedFile([employer('target', centroidAnchor())])
    const discovery = discoveryFile([
      discoveryAddress('target'),
      {
        ...discoveryAddress('target'),
        address: '456 Another Street, New York, NY 10002',
      },
    ])
    const { seedPath, discoveryPath } = await temporaryFiles(seed, discovery)
    const before = await readFile(seedPath, 'utf8')

    await expect(applyOfficeAddressesFromFile(seedPath, discoveryPath)).rejects.toThrow(
      /duplicate discovery id.*target/i,
    )
    expect(await readFile(seedPath, 'utf8')).toBe(before)
  })
})
