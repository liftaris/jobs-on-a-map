import { createHash } from 'node:crypto'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { approvedEmployerRegistry } from '../../src/data/approved-employer-registry'
import { fetchBoard, getBoardIdentity } from '../../src/data/job-boards/adapters'
import type { BoardConfig, Company } from '../../src/data/types'
import { classifyRole } from '../../src/data/roles/classifier'
import type { ApprovedEmployer } from '../../src/data/registry/types'
import {
  loadCandidateFile,
  loadManifest,
  sha256File,
  type CandidateRecord,
} from './contracts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const CANDIDATES_PATH = path.join(ROOT, 'data/curation/candidates.json')
const MANIFEST_PATH = path.join(ROOT, 'data/curation/manifest.json')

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
    logoPath: employer.logo.path,
    office: {
      label: employer.office.label,
      address: employer.office.address,
      latitude: employer.office.latitude,
      longitude: employer.office.longitude,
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

function logoMetadata(bytes: Uint8Array): {
  mediaType: 'image/png' | 'image/x-icon'
  width: number
  height: number
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return { mediaType: 'image/png', width: view.getUint32(16), height: view.getUint32(20) }
  }
  if (bytes.length >= 22 && view.getUint16(0, true) === 0 && view.getUint16(2, true) === 1) {
    return {
      mediaType: 'image/x-icon',
      width: bytes[6] === 0 ? 256 : bytes[6]!,
      height: bytes[7] === 0 ? 256 : bytes[7]!,
    }
  }
  throw new Error('Logo is not a supported PNG or ICO asset')
}

async function verifyOfficeEvidence(urls: readonly string[], needle: string): Promise<void> {
  const expected = normalizedText(needle)
  for (const url of urls) {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'JobOnAMap-curation/1.0' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) continue
    if (normalizedText(await response.text()).includes(expected)) return
  }
  throw new Error(`No employer-owned evidence contained address needle: ${needle}`)
}

async function verifyEmployerLive(
  employer: ApprovedEmployer,
  expected: NonNullable<CandidateRecord['representativeJob']>,
): Promise<void> {
  const config = boardConfig(employer)
  if (config.provider === 'lever') {
    await new Promise((resolve) => setTimeout(resolve, 1_000))
  }
  const snapshot = await fetchBoard(
    config,
    company(employer),
    AbortSignal.timeout(15_000),
    employer.locationOverrides,
  )
  const identity = getBoardIdentity(config)
  if (
    snapshot.companyId !== employer.id ||
    snapshot.provider !== config.provider ||
    snapshot.cacheKey !== identity.cacheKey
  ) {
    throw new Error(`Board identity mismatch for ${employer.id}`)
  }
  const classified = snapshot.jobs.map((job) => ({
    job,
    decision: classifyRole(
      {
        providerJobId: job.id.slice(`${snapshot.cacheKey}:`.length),
        title: job.title,
        team: job.team,
        department: job.department,
      },
      employer.roleOverrides,
    ),
  }))
  if (!classified.some(({ decision }) => decision.eligible)) {
    throw new Error(`No current eligible NYC technical role for ${employer.id}`)
  }
  const representative = classified.find(
    ({ job }) => job.id === `${snapshot.cacheKey}:${expected.providerJobId}`,
  )
  if (!representative) {
    throw new Error(`Representative job is no longer current for ${employer.id}`)
  }
  if (!representative.decision.eligible) {
    throw new Error(`Representative job is not role-eligible for ${employer.id}`)
  }
  const driftedFields = [
    representative.job.title.trim() === expected.title ? undefined : 'title',
    representative.job.locationLabel.trim() === expected.location ? undefined : 'location',
    representative.job.sourceUrl === expected.url ? undefined : 'url',
    representative.decision.roleFamily === expected.roleFamily ? undefined : 'roleFamily',
    representative.decision.ruleId === expected.ruleId ? undefined : 'ruleId',
    representative.decision.ruleVersion === expected.ruleVersion ? undefined : 'ruleVersion',
  ].filter((field): field is string => field !== undefined)
  if (driftedFields.length > 0) {
    throw new Error(
      `Representative job evidence drifted for ${employer.id}: ${driftedFields.join(', ')}`,
    )
  }
}

async function main(): Promise<void> {
  const live = process.argv.includes('--live')
  const manifest = await loadManifest(MANIFEST_PATH)
  const candidateFile = await loadCandidateFile(CANDIDATES_PATH)
  const digest = await sha256File(CANDIDATES_PATH)
  if (digest !== manifest.candidatesSha256) throw new Error('Candidate digest does not match manifest')

  const approvedCandidates = candidateFile.candidates.filter(({ status }) => status === 'approved')
  const approvedIds = approvedCandidates.map(({ id }) => id).toSorted()
  const registryIds = approvedEmployerRegistry.map(({ id }) => id).toSorted()
  if (JSON.stringify(approvedIds) !== JSON.stringify(registryIds)) {
    throw new Error('Approved candidate IDs do not match the production registry')
  }

  for (const employer of approvedEmployerRegistry) {
    const candidate = approvedCandidates.find(({ id }) => id === employer.id)
    if (
      !candidate?.representativeJob ||
      candidate.officeAddress === null ||
      candidate.addressEvidenceNeedle === null
    ) {
      throw new Error(`Candidate evidence missing for ${employer.id}`)
    }
    const logo = path.join(ROOT, 'public', employer.logo.path.replace(/^\//, ''))
    const logoBytes = await readFile(logo)
    const logoHash = createHash('sha256').update(logoBytes).digest('hex')
    const metadata = logoMetadata(logoBytes)
    if (
      logoHash !== employer.logo.sha256 ||
      metadata.mediaType !== employer.logo.mediaType ||
      metadata.width !== employer.logo.width ||
      metadata.height !== employer.logo.height
    ) {
      throw new Error(`Logo integrity evidence differs for ${employer.id}`)
    }
    if (candidate.officeAddress !== employer.office.address) {
      throw new Error(`Candidate and registry office addresses differ for ${employer.id}`)
    }
    const identity = getBoardIdentity(boardConfig(employer))
    if (candidate.provider !== employer.board.provider || candidate.boardId !== identity.boardId) {
      throw new Error(`Candidate and registry board identities differ for ${employer.id}`)
    }
    const candidateEvidence = new Set(candidate.evidenceUrls)
    if (employer.office.evidence.some(({ url }) => !candidateEvidence.has(url))) {
      throw new Error(`Candidate omits registry office evidence for ${employer.id}`)
    }
    if (!live) continue
    await verifyOfficeEvidence(candidate.evidenceUrls, candidate.addressEvidenceNeedle)
    await verifyEmployerLive(employer, candidate.representativeJob)
  }

  console.info(
    JSON.stringify({
      mode: live ? 'live' : 'offline',
      registryVersion: manifest.registryVersion,
      approved: approvedCandidates.length,
      pending: candidateFile.candidates.filter(({ status }) => status === 'pending').length,
      status: 'ok',
    }),
  )
}

await main()
