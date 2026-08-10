import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, rm, rmdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

import { isHttpsUrl } from '../../src/data/job-boards/validation'
import { assertApprovedEmployerRegistry } from '../../src/data/registry/validation'
import type { NycBorough } from '../../src/data/types'
import { atomicWriteJson } from './atomic-write'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SEEDS_PATH = path.join(ROOT, 'data/curation/employer-seeds.json')
const LOCK_TIMEOUT_MS = 5_000
const LOCK_RETRY_MS = 25
const BOROUGHS = new Set<NycBorough>([
  'manhattan',
  'brooklyn',
  'queens',
  'bronx',
  'staten-island',
])
const DISCOVERY_KEYS = [
  'id',
  'label',
  'address',
  'borough',
  'latitude',
  'longitude',
  'sourceUrl',
] as const

type JsonRecord = Record<string, unknown>
type SeedLock = { claimPath: string; directory: string }
type LockClaim = { name: string; ticket?: number }

function isErrnoException(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return !isErrnoException(error, 'ESRCH')
  }
}

function ownerPid(name: string): number | undefined {
  const value = Number(/^claim-(\d+)-/.exec(name)?.[1])
  return Number.isSafeInteger(value) && value > 0 ? value : undefined
}

async function lockClaims(directory: string): Promise<LockClaim[]> {
  const claims: LockClaim[] = []
  for (const name of await readdir(directory)) {
    const pid = ownerPid(name)
    if (pid === undefined) {
      await rm(path.join(directory, name), { force: true })
      continue
    }
    const claimPath = path.join(directory, name)
    if (!processIsAlive(pid)) {
      await rm(claimPath, { force: true })
      continue
    }
    try {
      const value = Number((await readFile(claimPath, 'utf8')).trim())
      claims.push({ name, ...(Number.isSafeInteger(value) && value > 0 ? { ticket: value } : {}) })
    } catch (error) {
      if (!isErrnoException(error, 'ENOENT')) throw error
    }
  }
  return claims
}

async function releaseSeedLock(lock: SeedLock): Promise<void> {
  await rm(lock.claimPath, { force: true })
  try {
    await rmdir(lock.directory)
  } catch (error) {
    if (!isErrnoException(error, 'ENOENT') && !isErrnoException(error, 'ENOTEMPTY')) throw error
  }
}

async function acquireSeedLock(seedPath: string): Promise<SeedLock> {
  const directory = `${seedPath}.lock`
  const deadline = Date.now() + LOCK_TIMEOUT_MS
  let claimName: string
  let claimPath: string
  while (true) {
    await mkdir(directory, { recursive: true })
    claimName = `claim-${process.pid}-${randomUUID()}`
    claimPath = path.join(directory, claimName)
    try {
      await writeFile(claimPath, '', { flag: 'wx' })
      break
    } catch (error) {
      if (!isErrnoException(error, 'ENOENT') || Date.now() >= deadline) throw error
    }
  }

  try {
    const ticket = Math.max(0, ...(await lockClaims(directory)).flatMap((claim) => claim.ticket ?? [])) + 1
    if (!Number.isSafeInteger(ticket)) throw new Error(`Office-address seed lock overflow: ${directory}`)
    await writeFile(claimPath, `${ticket}\n`)

    while (true) {
      const blocked = (await lockClaims(directory)).some(
        (claim) =>
          claim.name !== claimName &&
          (claim.ticket === undefined ||
            claim.ticket < ticket ||
            (claim.ticket === ticket && claim.name < claimName)),
      )
      if (!blocked) return { claimPath, directory }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for office-address seed lock: ${directory}`)
      }
      await sleep(LOCK_RETRY_MS)
    }
  } catch (error) {
    await releaseSeedLock({ claimPath, directory })
    throw error
  }
}

type DiscoveryAddress = {
  id: string
  label: string
  address: string
  borough: NycBorough
  latitude: number
  longitude: number
  sourceUrl: string
}

type IdentifiedDiscoveryAddress = {
  id: string
  index: number
  value: JsonRecord
}

type EmployerSeed = JsonRecord & {
  id: string
  anchor: JsonRecord
}

export type EmployerSeedFile = {
  schemaVersion: 1
  reviewedOn: string
  minimumPublishedCount: number
  employers: EmployerSeed[]
}

export type ApplyOfficeAddressesSummary = {
  input: number
  applied: number
  skippedExisting: number
  unresolvedCentroids: number
}

export type ApplyOfficeAddressesResult = {
  seedFile: EmployerSeedFile
  summary: ApplyOfficeAddressesSummary
}

function fail(label: string, message: string): never {
  throw new Error(`${label} ${message}`)
}

function record(value: unknown, label: string): JsonRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(label, 'must be an object')
  }
  return value as JsonRecord
}

function onlyKeys(value: JsonRecord, allowed: readonly string[], label: string): void {
  const undeclared = Object.keys(value).find((key) => !allowed.includes(key))
  if (undeclared !== undefined) fail(label, `has undeclared key: ${undeclared}`)
}

function trimmedString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value) {
    fail(label, 'must be a non-empty trimmed string')
  }
  return value
}

function dateOnly(value: unknown, label: string): string {
  const date = trimmedString(value, label)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(label, 'must be YYYY-MM-DD')

  const [year, month, day] = date.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    fail(label, 'must be a valid YYYY-MM-DD date')
  }
  return date
}

function coordinate(
  value: unknown,
  label: string,
  minimum: number,
  maximum: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    fail(label, `must be a finite number from ${minimum} to ${maximum}`)
  }
  return value
}

function borough(value: unknown, label: string): NycBorough {
  if (typeof value !== 'string' || !BOROUGHS.has(value as NycBorough)) {
    fail(label, 'must be a supported NYC borough')
  }
  return value as NycBorough
}

function httpsUrl(value: unknown, label: string): string {
  if (!isHttpsUrl(value)) fail(label, 'must be an HTTPS URL without credentials')
  return value
}

function parseEmployerSeedFile(value: unknown): EmployerSeedFile {
  const root = record(value, 'employer seeds')
  onlyKeys(
    root,
    ['schemaVersion', 'reviewedOn', 'minimumPublishedCount', 'employers'],
    'employer seeds',
  )
  if (root.schemaVersion !== 1) fail('employer seeds schemaVersion', 'must be 1')
  const reviewedOn = dateOnly(root.reviewedOn, 'employer seeds reviewedOn')
  if (
    typeof root.minimumPublishedCount !== 'number' ||
    !Number.isSafeInteger(root.minimumPublishedCount) ||
    root.minimumPublishedCount < 21
  ) {
    fail('employer seeds minimumPublishedCount', 'must be a safe integer of at least 21')
  }
  if (!Array.isArray(root.employers)) fail('employer seeds employers', 'must be an array')

  const employers = root.employers.map((value, index) => {
    const employer = record(value, `employer seeds employers[${index}]`)
    if ('sequence' in employer) fail(`employer seeds employers[${index}]`, 'must not declare sequence')
    return employer
  })
  assertApprovedEmployerRegistry(
    employers.map((employer, index) => ({ sequence: (index + 1) * 10, ...employer })),
  )

  return {
    schemaVersion: 1,
    reviewedOn,
    minimumPublishedCount: root.minimumPublishedCount,
    employers: employers as EmployerSeed[],
  }
}

function parseDiscoveryAddress(value: unknown, index: number): DiscoveryAddress {
  const label = `addresses[${index}]`
  const item = record(value, label)
  onlyKeys(item, DISCOVERY_KEYS, label)
  return {
    id: trimmedString(item.id, `${label}.id`),
    label: trimmedString(item.label, `${label}.label`),
    address: trimmedString(item.address, `${label}.address`),
    borough: borough(item.borough, `${label}.borough`),
    latitude: coordinate(item.latitude, `${label}.latitude`, 40.49, 40.93),
    longitude: coordinate(item.longitude, `${label}.longitude`, -74.27, -73.68),
    sourceUrl: httpsUrl(item.sourceUrl, `${label}.sourceUrl`),
  }
}

function parseDiscoveryFile(value: unknown): {
  foundOn: string
  addresses: IdentifiedDiscoveryAddress[]
} {
  const root = record(value, 'discovery file')
  onlyKeys(root, ['schemaVersion', 'foundOn', 'addresses'], 'discovery file')
  if (root.schemaVersion !== 1) fail('discovery file schemaVersion', 'must be 1')
  const foundOn = dateOnly(root.foundOn, 'discovery file foundOn')
  if (!Array.isArray(root.addresses)) fail('discovery file addresses', 'must be an array')

  const addresses = root.addresses.map((value, index) => {
    const item = record(value, `addresses[${index}]`)
    return {
      id: trimmedString(item.id, `addresses[${index}].id`),
      index,
      value: item,
    }
  })
  const ids = new Set<string>()
  for (const address of addresses) {
    if (ids.has(address.id)) throw new Error(`Duplicate discovery id: ${address.id}`)
    ids.add(address.id)
  }
  return { foundOn, addresses }
}

export function applyOfficeAddresses(
  seedFileValue: unknown,
  discoveryFileValue: unknown,
): ApplyOfficeAddressesResult {
  const seedFile = parseEmployerSeedFile(seedFileValue)
  const discoveryFile = parseDiscoveryFile(discoveryFileValue)
  const employersById = new Map(seedFile.employers.map((employer) => [employer.id, employer]))

  for (const address of discoveryFile.addresses) {
    if (!employersById.has(address.id)) throw new Error(`Unknown employer id: ${address.id}`)
  }

  let skippedExisting = 0
  const discoveriesById = new Map<string, DiscoveryAddress>()
  for (const address of discoveryFile.addresses) {
    const employer = employersById.get(address.id)!
    if (employer.anchor.kind === 'exact') {
      skippedExisting += 1
      continue
    }
    discoveriesById.set(address.id, parseDiscoveryAddress(address.value, address.index))
  }

  const employers = seedFile.employers.map((employer) => {
    const discovery = discoveriesById.get(employer.id)
    if (discovery === undefined) return employer

    return {
      ...employer,
      anchor: {
        kind: 'exact',
        confidence: 'likely',
        label: discovery.label,
        address: discovery.address,
        borough: discovery.borough,
        latitude: discovery.latitude,
        longitude: discovery.longitude,
        evidence: [
          {
            url: discovery.sourceUrl,
            kind: 'office-address',
            verifiedAt: discoveryFile.foundOn,
          },
        ],
        reviewedAt: discoveryFile.foundOn,
      },
    }
  })
  const unresolvedCentroids = employers.filter((employer) => employer.anchor.kind !== 'exact').length
  const reviewedOn =
    discoveriesById.size > 0 && discoveryFile.foundOn > seedFile.reviewedOn
      ? discoveryFile.foundOn
      : seedFile.reviewedOn

  return {
    seedFile: { ...seedFile, reviewedOn, employers },
    summary: {
      input: discoveryFile.addresses.length,
      applied: discoveriesById.size,
      skippedExisting,
      unresolvedCentroids,
    },
  }
}

export async function applyOfficeAddressesFromFile(
  seedPath: string,
  discoveryPath: string,
): Promise<ApplyOfficeAddressesSummary> {
  const canonicalSeedPath = await realpath(seedPath)
  const lock = await acquireSeedLock(canonicalSeedPath)
  try {
    const [seedContents, discoveryContents] = await Promise.all([
      readFile(canonicalSeedPath, 'utf8'),
      readFile(discoveryPath, 'utf8'),
    ])
    const result = applyOfficeAddresses(JSON.parse(seedContents), JSON.parse(discoveryContents))
    if (result.summary.applied > 0) await atomicWriteJson(canonicalSeedPath, result.seedFile)
    return result.summary
  } finally {
    await releaseSeedLock(lock)
  }
}

function inputPathFromArguments(arguments_: string[]): string {
  const normalized = arguments_[0] === '--' ? arguments_.slice(1) : arguments_
  if (normalized.length !== 2 || normalized[0] !== '--input' || normalized[1]?.length === 0) {
    throw new Error('Usage: bun run curate:apply-office-addresses -- --input <path>')
  }
  return path.resolve(normalized[1])
}

async function main(): Promise<void> {
  const inputPath = inputPathFromArguments(process.argv.slice(2))
  const summary = await applyOfficeAddressesFromFile(SEEDS_PATH, inputPath)
  console.info(JSON.stringify(summary))
}

const invokedPath = process.argv[1]
if (invokedPath !== undefined && path.resolve(invokedPath) === fileURLToPath(import.meta.url)) {
  await main()
}
