import { createHash } from 'node:crypto'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { assertApprovedEmployerRegistry } from '../../src/data/registry/validation'
import { atomicWriteJson } from './atomic-write'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SEEDS_PATH = path.join(ROOT, 'data/curation/employer-seeds.json')
const REGISTRY_PATH = path.join(ROOT, 'data/registry/employers.json')
const MANIFEST_PATH = path.join(ROOT, 'data/registry/manifest.json')
const REGISTRY_VERSION = '2026-08-09.1'

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`)
  }
  return value as Record<string, unknown>
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const undeclared = Object.keys(value).find((key) => !allowed.includes(key))
  if (undeclared) throw new Error(`${label} has undeclared key: ${undeclared}`)
}

async function main(): Promise<void> {
  const source = record(JSON.parse(await readFile(SEEDS_PATH, 'utf8')), 'employer seeds')
  onlyKeys(source, ['schemaVersion', 'reviewedOn', 'minimumPublishedCount', 'employers'], 'employer seeds')
  if (source.schemaVersion !== 1) throw new Error('employer seeds schemaVersion must be 1')
  if (typeof source.reviewedOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(source.reviewedOn)) {
    throw new Error('employer seeds reviewedOn must be YYYY-MM-DD')
  }
  if (
    typeof source.minimumPublishedCount !== 'number' ||
    !Number.isSafeInteger(source.minimumPublishedCount) ||
    source.minimumPublishedCount < 21
  ) {
    throw new Error('employer seeds minimumPublishedCount must be at least 21')
  }
  if (!Array.isArray(source.employers)) throw new Error('employer seeds employers must be an array')

  const ordered = source.employers
    .map((value, index) => {
      const employer = record(value, `employer seeds employers[${index}]`)
      if ('sequence' in employer) throw new Error('seed employers must not declare sequence')
      return employer
    })
    .toSorted((left, right) => {
      const leftId = typeof left.id === 'string' ? left.id : ''
      const rightId = typeof right.id === 'string' ? right.id : ''
      return leftId.localeCompare(rightId)
    })
    .map((employer, index) => ({ sequence: (index + 1) * 10, ...employer }))
  const employers = assertApprovedEmployerRegistry(ordered)
  if (employers.length < source.minimumPublishedCount) {
    throw new Error(
      `Generated registry has ${employers.length} employers; expected at least ${source.minimumPublishedCount}`,
    )
  }

  const canonical = `${JSON.stringify(employers)}\n`
  const digest = createHash('sha256').update(canonical).digest('hex')
  const generated = {
    schemaVersion: 1,
    registryVersion: REGISTRY_VERSION,
    generatedOn: source.reviewedOn,
    employerCount: employers.length,
    employers,
  }
  await atomicWriteJson(REGISTRY_PATH, generated)
  const outputDigest = createHash('sha256')
    .update(`${JSON.stringify(generated, null, 2)}\n`)
    .digest('hex')
  await atomicWriteJson(MANIFEST_PATH, {
    schemaVersion: 1,
    registryVersion: REGISTRY_VERSION,
    generatedOn: source.reviewedOn,
    seedPath: 'data/curation/employer-seeds.json',
    minimumPublishedCount: source.minimumPublishedCount,
    employerCount: employers.length,
    employersSha256: digest,
    outputSha256: outputDigest,
  })
  console.info(JSON.stringify({ registryVersion: REGISTRY_VERSION, employerCount: employers.length, digest }))
}

await main()
