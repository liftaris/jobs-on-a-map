import path from 'node:path'
import { stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { approvedEmployerRegistry } from '../../src/data/approved-employer-registry'
import { fetchBoard, getBoardIdentity } from '../../src/data/job-boards/adapters'
import type { BoardConfig, Company } from '../../src/data/types'
import { classifyRole } from '../../src/data/roles/classifier'
import type { ApprovedEmployer } from '../../src/data/registry/types'
import { loadCandidateFile, loadManifest, sha256File } from './contracts'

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

async function verifyEmployerLive(employer: ApprovedEmployer, representativeJobId: string): Promise<void> {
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
    ({ job }) => job.id === `${snapshot.cacheKey}:${representativeJobId}`,
  )
  if (!representative) {
    throw new Error(`Representative job is no longer current for ${employer.id}`)
  }
  if (!representative.decision.eligible) {
    throw new Error(`Representative job is not role-eligible for ${employer.id}`)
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
    if ((await stat(logo)).size < 1) throw new Error(`Logo is empty for ${employer.id}`)
    if (candidate.officeAddress !== employer.office.address) {
      throw new Error(`Candidate and registry office addresses differ for ${employer.id}`)
    }
    if (!live) continue
    await verifyOfficeEvidence(candidate.evidenceUrls, candidate.addressEvidenceNeedle)
    await verifyEmployerLive(employer, candidate.representativeJob.providerJobId)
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
