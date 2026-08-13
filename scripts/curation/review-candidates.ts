import { createHash } from 'node:crypto'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import generatedRegistry from '../../data/registry/employers.json' with { type: 'json' }
import registryManifest from '../../data/registry/manifest.json' with { type: 'json' }
import { approvedEmployerRegistry } from '../../src/data/approved-employer-registry'
import { fetchBoard, getBoardIdentity } from '../../src/data/job-boards/adapters'
import { classifyRole } from '../../src/data/roles/classifier'
import type { ApprovedEmployer } from '../../src/data/registry/types'
import type { BoardConfig, Company } from '../../src/data/types'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const REGISTRY_PATH = path.join(ROOT, 'data/registry/employers.json')

function boardConfig(employer: ApprovedEmployer): BoardConfig {
  switch (employer.board.provider) {
    case 'greenhouse':
      return { provider: 'greenhouse', boardToken: employer.board.boardToken }
    case 'ashby':
      return { provider: 'ashby', boardName: employer.board.boardName }
    case 'lever':
      return { provider: 'lever', site: employer.board.site }
  }
}

function company(employer: ApprovedEmployer): Company {
  return {
    id: employer.id,
    name: employer.name,
    domain: employer.domain,
    logoPath: employer.logo?.path,
    location: {
      state: 'anchored',
      office: { ...employer.anchor, evidenceDate: employer.anchor.reviewedAt },
    },
  }
}

function normalizedText(value: string): string {
  return value
    .replace(/<[^>]+>/g, ' ')
    .replace(/\\u003c[^>]*>/gi, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase()
}

async function verifyExactEvidence(employer: ApprovedEmployer): Promise<void> {
  if (employer.anchor.kind !== 'exact') return
  const expected = normalizedText(employer.anchor.address)
  const streetCore = normalizedText(employer.anchor.address.split(',')[0]!).replace(
    /\b(?:center|centre)\b/g,
    'centr',
  )
  const streetNumber = expected.split(' ')[0]
  const zip = employer.anchor.address.match(/\b\d{5}\b/)?.[0]
  for (const evidence of employer.anchor.evidence) {
    const response = await fetch(evidence.url, {
      headers: { 'User-Agent': 'JobOnAMap-curation/1.0' },
      signal: AbortSignal.timeout(15_000),
    })
    if (response.ok) {
      const content = normalizedText(await response.text()).replace(/\b(?:center|centre)\b/g, 'centr')
      if (
        content.includes(expected) ||
        content.includes(streetCore) ||
        (streetNumber && zip && content.includes(streetNumber) && content.includes(zip))
      ) return
    }
  }
  throw new Error(`No exact-anchor evidence contained the reviewed address for ${employer.id}`)
}

function logoMetadata(bytes: Uint8Array): { mediaType: 'image/png' | 'image/x-icon'; width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { mediaType: 'image/png', width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (bytes.length >= 22 && view.getUint16(0, true) === 0 && view.getUint16(2, true) === 1) {
    return { mediaType: 'image/x-icon', width: bytes[6] === 0 ? 256 : bytes[6]!, height: bytes[7] === 0 ? 256 : bytes[7]! }
  }
  throw new Error('Logo is not a supported PNG or ICO asset')
}

async function verifyLocalLogo(employer: ApprovedEmployer): Promise<void> {
  if (!employer.logo) return
  const target = path.join(ROOT, 'public', employer.logo.path.replace(/^\//, ''))
  const bytes = await readFile(target)
  const hash = createHash('sha256').update(bytes).digest('hex')
  const metadata = logoMetadata(bytes)
  if (
    hash !== employer.logo.sha256 ||
    metadata.mediaType !== employer.logo.mediaType ||
    metadata.width !== employer.logo.width ||
    metadata.height !== employer.logo.height
  ) {
    throw new Error(`Logo integrity evidence differs for ${employer.id}`)
  }
}

async function verifyEmployerLive(employer: ApprovedEmployer): Promise<void> {
  const config = boardConfig(employer)
  const snapshot = await fetchBoard(
    config,
    company(employer),
    AbortSignal.timeout(15_000),
    employer.locationOverrides,
  )
  const identity = getBoardIdentity(config)
  if (snapshot.companyId !== employer.id || snapshot.provider !== config.provider || snapshot.cacheKey !== identity.cacheKey) {
    throw new Error(`Board identity mismatch for ${employer.id}`)
  }
  const expected = employer.representativeRole
  const representative = snapshot.jobs.find(
    (job) => job.id === `${snapshot.cacheKey}:${expected.providerJobId}`,
  )
  if (!representative) throw new Error(`Representative job is no longer current for ${employer.id}`)
  const decision = classifyRole(
    {
      providerJobId: expected.providerJobId,
      title: representative.title,
      team: representative.team,
      department: representative.department,
    },
    employer.roleOverrides,
  )
  const drifted = [
    normalizedText(representative.title) === normalizedText(expected.title) ? undefined : 'title',
    normalizedText(representative.locationLabel) === normalizedText(expected.location)
      ? undefined
      : 'location',
    representative.sourceUrl === expected.url ? undefined : 'url',
    decision.eligible && decision.roleFamily === expected.roleFamily ? undefined : 'roleFamily',
    decision.ruleId === expected.ruleId ? undefined : 'ruleId',
    decision.ruleVersion === expected.ruleVersion ? undefined : 'ruleVersion',
  ].filter((field): field is string => field !== undefined)
  if (drifted.length > 0) throw new Error(`Representative job evidence drifted for ${employer.id}: ${drifted.join(', ')}`)
}

async function main(): Promise<void> {
  const live = process.argv.includes('--live')
  if (generatedRegistry.employerCount !== approvedEmployerRegistry.length) {
    throw new Error('Generated registry count does not match validated registry')
  }
  if (approvedEmployerRegistry.length < registryManifest.minimumPublishedCount) {
    throw new Error('Generated registry does not satisfy the publication minimum')
  }
  const outputDigest = createHash('sha256').update(await readFile(REGISTRY_PATH)).digest('hex')
  if (outputDigest !== registryManifest.outputSha256) throw new Error('Generated registry digest mismatch')

  for (const employer of approvedEmployerRegistry) {
    await verifyLocalLogo(employer)
    if (!live) continue
    await verifyEmployerLive(employer)
    await verifyExactEvidence(employer)
  }

  console.info(
    JSON.stringify({
      mode: live ? 'live' : 'offline',
      registryVersion: generatedRegistry.registryVersion,
      employers: approvedEmployerRegistry.length,
      exact: approvedEmployerRegistry.filter(({ anchor }) => anchor.kind === 'exact').length,
      centroids: approvedEmployerRegistry.filter(({ anchor }) => anchor.kind !== 'exact').length,
      status: 'ok',
    }),
  )
}

await main()
